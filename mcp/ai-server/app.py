import os
import sys
import json
import logging
import time
import re
from typing import Dict, Any, Optional
from pydantic import BaseModel, Field
from fastapi import FastAPI, HTTPException
from dotenv import load_dotenv
from google import genai
from google.genai import types as genai_types
import uvicorn

# Load environment variables
# Only this service's own .env (not a .env further up, which may set PORT for the API).
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

# Setup logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("smartsave-ai-server")

# Configure Gemini if key is provided
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
GEMINI_TIMEOUT_S = float(os.getenv("GEMINI_TIMEOUT_S", "20"))
# Total time for all Gemini attempts on one bill. A second attempt is made only
# if it can finish inside this budget; otherwise the keyword rules answer.
# This keeps /verify well under the API's timeout for this service (45 s).
GEMINI_BUDGET_S = float(os.getenv("GEMINI_BUDGET_S", "30"))
_gemini_client = None
if GEMINI_API_KEY:
    # google-genai replaces the deprecated google-generativeai package.
    _gemini_client = genai.Client(
        api_key=GEMINI_API_KEY,
        http_options=genai_types.HttpOptions(timeout=int(GEMINI_TIMEOUT_S * 1000)),
    )
    logger.info("Gemini API configured.")
else:
    logger.warning("GEMINI_API_KEY not set. Using the built-in keyword rules.")

# ── Pydantic Request/Response Models ────────────────────────────────

class OCRFields(BaseModel):
    merchant: Optional[str] = "Unknown Merchant"
    date: Optional[str] = None
    amount: Optional[str] = "0.00"

class OCRPayload(BaseModel):
    rawText: str = ""
    merchant: Optional[str] = None
    date: Optional[str] = None
    amount: Optional[str] = None
    confidence: Optional[float] = 0.95
    pages: Optional[int] = 1
    fields: Optional[OCRFields] = None

class VerificationResponse(BaseModel):
    approved: bool = Field(..., description="True if the expense is classified as essential, False otherwise")
    essential: bool = Field(..., description="True if the category is essential, False otherwise")
    category: str = Field(..., description="Sub-category classification (e.g. Medical, Rent, Gaming)")
    confidence: float = Field(..., description="Classification confidence score from 0.0 to 1.0")
    reason: str = Field(..., description="Reasoning statement justifying the decision")
    model: str = Field("gemini", description="AI model name utilized")

# ── Prompt Templates ───────────────────────────────────────────────

SYSTEM_PROMPT = """
You are the SmartSave AI Wallet Verification engine. Your role is to determine if an uploaded receipt or invoice represents an ESSENTIAL or NON-ESSENTIAL expense.

ESSENTIAL Categories (always result in approved=true, essential=true):
- Medical (doctor bills, hospital visits, pharmacy)
- Education (tuition, textbooks)
- Electricity (power bills)
- Water (water utilities)
- Gas (heating gas utilities)
- Internet (home internet subscription)
- Rent (monthly lease, landlord payments)
- Insurance (car, health, home insurance)
- Government Fee (tax, DMV fee, government fine)
- Transportation (bus, train, transit, Uber/Lyft rides)
- Food Essentials (grocery stores, supermarket essentials)
- Emergency Repairs (plumbing, car repair, home maintenance)

NON-ESSENTIAL Categories (always result in approved=false, essential=false):
- Shopping (retail, department stores, general items)
- Luxury (designer wear, high-end brands)
- Gaming (video games, digital currency purchases)
- Entertainment (movies, concerts, streaming services like Netflix)
- Vacation (flights, hotels, trips)
- Restaurant (cafes, Starbucks, dining out, fast food)
- Electronics (gadgets, new phones, game consoles)
- Fashion (clothing retail stores, shoes)
- Subscription Services (software, non-essential monthly renewals)

You must return a raw JSON object ONLY. Do not enclose the output in ```json markdown code blocks. The response schema must be:
{
    "approved": boolean,
    "essential": boolean,
    "category": string,
    "confidence": float,
    "reason": string,
    "model": "gemini"
}
"""

# ── Local Heuristic Fallback Engine ────────────────────────────────

def local_heuristic_classify(payload: OCRPayload) -> Dict[str, Any]:
    """Offline backup semantic rules classifier."""
    logger.info("Executing local heuristic classifier...")
    
    # Extract keywords from rawText or fields
    text_corpus = (payload.rawText or "").lower()
    merchant = (payload.merchant or (payload.fields.merchant if payload.fields else None) or "unknown").lower()

    # Define classification map — ORDER MATTERS: essential checks run first
    rules = [
        # ── MEDICAL / HEALTH ───────────────────────────────────────────────────
        (
            r"\b(?:medical|hospital|clinic|doctor|dentist|pharmacy|pharmacist|chemist|emergency room|"
            r"patient|prescription|treatment|diagnosis|surgery|nursing|physiotherapy|medicine|"
            r"ward|outpatient|inpatient|laboratory|lab report|blood test|x-?ray|mri|"
            r"consultation|specialist|pediatric|gynecology|orthopedic|cardiology)\b",
            "Medical", True
        ),
        # ── EDUCATION / SCHOOL ─────────────────────────────────────────────────
        (
            r"\b(?:school|college|university|tuition|textbook|"
            r"admission|enrollment|semester|"
            r"daycare|day care|nursery|kindergarten|preschool|"
            r"high school|primary school|secondary school|boarding school|"
            r"tuition fee|admission fee|exam fee|school fee|sports fee|transport fee|"
            r"library fee|registration fee|lab fee|laboratory fee|"
            r"term fee|educational)\b",
            "Education", True
        ),
        # ── ELECTRICITY / POWER ────────────────────────────────────────────────
        (
            r"\b(?:electricity|electric bill|electric company|con edison|pge|energy bill|kwh|"
            r"kilowatt|meter reading|power bill|light bill|energy charge)\b",
            "Electricity", True
        ),
        # ── WATER ─────────────────────────────────────────────────────────────
        (
            r"\b(?:water bill|sewer|utility water|water supply|water charge|"
            r"water meter|water authority)\b",
            "Water", True
        ),
        # ── GAS / HEATING ─────────────────────────────────────────────────────
        (
            r"\b(?:gas bill|heating|utility gas|natural gas|lpg|pipeline gas|"
            r"gas meter|gas supply|gas charge)\b",
            "Gas", True
        ),
        # ── INTERNET / TELECOM ────────────────────────────────────────────────
        (
            r"\b(?:internet|wifi|comcast|xfinity|broadband|verizon|charter|"
            r"att|at&t|spectrum|telecoms?|phone bill|mobile bill|data plan|"
            r"monthly subscription internet)\b",
            "Internet", True
        ),
        # ── RENT / HOUSING ────────────────────────────────────────────────────
        (
            r"\b(?:rent|lease|landlord|apartment|housing|tenancy|"
            r"monthly rent|rental payment|rent receipt)\b",
            "Rent", True
        ),
        # ── INSURANCE ─────────────────────────────────────────────────────────
        (
            r"\b(?:insurance|geico|allstate|state farm|health insurance|"
            r"insurance premium|policy number|indemnity|life insurance|motor insurance|"
            r"insurance payment|insurance receipt)\b",
            "Insurance", True
        ),
        # ── GOVERNMENT / TAX / LEGAL ──────────────────────────────────────────
        (
            r"\b(?:dmv|irs|government fee|passport|visa application|court fee|traffic fine|"
            r"license renewal|municipality|municipal|council tax|income tax|property tax|tax payment)\b",
            "Government Fee", True
        ),
        # ── TRANSPORTATION ────────────────────────────────────────────────────
        (
            r"\b(?:uber|lyft|transit|metro|subway|bus fare|bus pass|train|railway|"
            r"taxi|cab fare|commute|toll|fuel bill|petrol bill)\b",
            "Transportation", True
        ),
        # ── GROCERIES / FOOD ESSENTIALS ───────────────────────────────────────
        (
            r"\b(?:grocery|groceries|safeway|kroger|supermarket|trader joe|whole foods|"
            r"aldi|lidl|publix|food essentials|fresh market|produce|provisions)\b",
            "Food Essentials", True
        ),
        # ── EMERGENCY REPAIRS ─────────────────────────────────────────────────
        (
            r"\b(?:repair|mechanic|plumber|plumbing|locksmith|handyman|"
            r"home repair|car repair|hvac|electrician)\b",
            "Emergency Repairs", True
        ),
        # ── NON-ESSENTIAL: RESTAURANT / FOOD OUT ──────────────────────────────
        (
            r"\b(?:starbucks|coffee|restaurant|cafe|dining|mcdonald|burger|pizza|"
            r"deli|sushi|donut|dessert|bakery|fast food|takeout|takeaway|food court)\b",
            "Restaurant", False
        ),
        # ── NON-ESSENTIAL: GAMING ─────────────────────────────────────────────
        (
            r"\b(?:gaming|games?|gamestop|steam|playstation|ps5|xbox|nintendo|epic games|riot|"
            r"game pass|game console|video game|esports)\b",
            "Gaming", False
        ),
        # ── NON-ESSENTIAL: STREAMING/SUBSCRIPTIONS ────────────────────────────
        (
            r"\b(?:netflix|spotify|hulu|disney|hbo|youtube premium|"
            r"prime video|apple tv|streaming|subscription service)\b",
            "Subscription Services", False
        ),
        # ── NON-ESSENTIAL: ENTERTAINMENT ──────────────────────────────────────
        (
            r"\b(?:movie|cinema|theater|theatre|concerts?|ticketmaster|arena|"
            r"theme park|amusement|entertainment venue|nightclub|bar)\b",
            "Entertainment", False
        ),
        # ── NON-ESSENTIAL: VACATION / TRAVEL ──────────────────────────────────
        (
            r"\b(?:hotel|resort|vacation|cruise|airbnb|holiday|airline|flight|"
            r"travel agency|leisure travel|tourist)\b",
            "Vacation", False
        ),
        # ── NON-ESSENTIAL: LUXURY ─────────────────────────────────────────────
        (
            r"\b(?:gucci|fendi|luxury|louis vuitton|prada|rolex|versace|"
            r"burberry|high-end|designer|premium brand)\b",
            "Luxury", False
        ),
        # ── NON-ESSENTIAL: ELECTRONICS ────────────────────────────────────────
        (
            r"\b(?:apple store|best buy|gadget|console|iphone|ipad|macbook|"
            r"samsung|laptop purchase|new phone|electronics store)\b",
            "Electronics", False
        ),
        # ── NON-ESSENTIAL: FASHION ────────────────────────────────────────────
        (
            r"\b(?:zara|h&m|fashion|clothing store|shoes|apparel|mall|"
            r"department store|footwear|accessories)\b",
            "Fashion", False
        ),
        # ── NON-ESSENTIAL: GENERAL SHOPPING ───────────────────────────────────
        (
            r"\b(?:target|walmart|costco|amazon|ebay|shopping|retail|"
            r"merchandise|wholesale|outlet|general store)\b",
            "Shopping", False
        ),
    ]


    # Score every category instead of taking the first match: a bill can mention
    # words from several. A hit in the merchant name counts double.
    best = {True: (0, ""), False: (0, "")}
    for pattern, category, is_essential in rules:
        hits = {m.lower() for m in re.findall(pattern, text_corpus)}
        merchant_hits = {m.lower() for m in re.findall(pattern, merchant)}
        score = len(hits) + 2 * len(merchant_hits)
        if score > best[is_essential][0]:
            best[is_essential] = (score, category)

    ess_score, ess_category = best[True]
    non_score, non_category = best[False]
    name = merchant.title()

    if ess_score == 0 and non_score == 0:
        # Nothing matched: do not approve, and say so plainly.
        return {
            "approved": False,
            "essential": False,
            "category": "Unrecognized",
            "confidence": 0.5,
            "reason": f"Could not match '{name}' or the document text to an essential expense category, so the withdrawal is not approved.",
            "model": "heuristic-fallback",
        }

    # A wrong rejection can be fixed by uploading a better bill; a wrong payout
    # cannot be undone. So a tie goes to non-essential.
    if ess_score > non_score:
        mixed = non_score > 0
        return {
            "approved": True,
            "essential": True,
            "category": ess_category,
            "confidence": 0.7 if mixed else 0.95,
            "reason": f"'{name}' looks like a {ess_category} expense, which is essential."
            + (f" Some words also suggest {non_category}." if mixed else ""),
            "model": "heuristic-fallback",
        }

    mixed = ess_score > 0
    return {
        "approved": False,
        "essential": False,
        "category": non_category,
        "confidence": 0.7 if mixed else 0.95,
        "reason": f"'{name}' looks like a {non_category} expense, which is not essential."
        + (f" Some words suggest {ess_category}, but not clearly enough to unlock strict savings." if mixed else ""),
        "model": "heuristic-fallback",
    }

# ── Gemini Invoker with Retry and Timeout ──────────────────────────

def gemini_classify(payload: OCRPayload) -> Dict[str, Any]:
    """Query Google Gemini API using generativeai library."""
    if _gemini_client is None:
        logger.warning("No GEMINI_API_KEY, using the keyword rules")
        return local_heuristic_classify(payload)

    # Resolve all available fields — top-level take priority, then nested fields object
    merchant = payload.merchant or (payload.fields.merchant if payload.fields else None) or "Unknown Merchant"
    date = payload.date or (payload.fields.date if payload.fields else None) or "not found on the document"
    amount = payload.amount or (payload.fields.amount if payload.fields else None) or "0.00"
    raw_text = payload.rawText or ""

    user_content = f"""Verify the following OCR receipt/invoice metadata and classify the expense:
- Merchant / Provider: {merchant}
- Date: {date}
- Amount: ${amount}
- Full OCR Text extracted from document:
{raw_text if raw_text.strip() else '(No readable text extracted from document)'}

Based on the above, determine if this is an ESSENTIAL or NON-ESSENTIAL expense and return the JSON schema."""

    logger.info(f"Gemini prompt prepared — merchant: {merchant}, amount: {amount}, rawText chars: {len(raw_text)}")

    # At most 2 attempts, and only while GEMINI_BUDGET_S allows (see above).
    max_retries = 2
    base_backoff = 1.0

    started = time.monotonic()
    for attempt in range(max_retries):
        try:
            logger.info(f"Querying Gemini API (Attempt {attempt + 1}/{max_retries})...")
            
            response = _gemini_client.models.generate_content(
                model=GEMINI_MODEL,
                contents=user_content,
                config=genai_types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    response_mime_type="application/json",
                ),
            )

            if response and response.text:
                clean_text = response.text.strip()
                # Clean code blocks if LLM ignored strict instructions
                if clean_text.startswith("```"):
                    clean_text = re.sub(r"^```(?:json)?\n|```$", "", clean_text, flags=re.MULTILINE).strip()
                
                parsed_json = json.loads(clean_text)
                # Confirm all keys are present
                keys = ["approved", "essential", "category", "confidence", "reason"]
                if all(k in parsed_json for k in keys):
                    parsed_json["model"] = GEMINI_MODEL
                    # The model's "approved" must agree with "essential".
                    parsed_json["approved"] = bool(parsed_json["essential"]) and bool(parsed_json["approved"])
                    parsed_json["confidence"] = max(0.0, min(1.0, float(parsed_json["confidence"])))
                    return parsed_json

            raise ValueError("Empty or invalid structured JSON returned by model.")

        except Exception as e:
            logger.warning(f"Gemini generation attempt {attempt + 1} failed: {e}")
            backoff = base_backoff * (2 ** attempt)
            elapsed = time.monotonic() - started
            if attempt < max_retries - 1 and elapsed + backoff + GEMINI_TIMEOUT_S <= GEMINI_BUDGET_S:
                time.sleep(backoff)
            else:
                logger.error("All Gemini API attempts failed. Falling back to local semantic parser.")
                return local_heuristic_classify(payload)

    return local_heuristic_classify(payload)

# ── HTTP API ──────────────────────────────────────────────────────

app = FastAPI(title="SmartSave AI Verification Service", version="1.1.0")


@app.post("/verify", response_model=VerificationResponse)
def verify_endpoint(payload: OCRPayload):
    """Exposes HTTP REST endpoint for expense document classification verification."""
    try:
        result = gemini_classify(payload)
        return VerificationResponse(**result)
    except Exception as e:
        logger.error(f"REST API /verify error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/health")
def health():
    return {"status": "UP", "mode": "gemini" if GEMINI_API_KEY else "heuristic"}

def build_mcp():
    """Optional MCP (stdio) interface with the same classifier."""
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP("AI-Verification-Server")

    @mcp.tool()
    def verify_expense(ocr_data: dict) -> dict:
        """Classify whether an OCR-read receipt is an ESSENTIAL or NON-ESSENTIAL expense."""
        try:
            return gemini_classify(OCRPayload(**ocr_data))
        except Exception as e:  # noqa: BLE001
            return {"approved": False, "essential": False, "category": "Unknown", "confidence": 0.0,
                    "reason": f"Error parsing input data: {e}", "model": "error-state"}

    return mcp


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "mcp":
        build_mcp().run()
    else:
        uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "5002")))

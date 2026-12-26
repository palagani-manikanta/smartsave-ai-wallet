"""Make the image and scanned-PDF sample bills in demo/.

The .txt bills in demo/ are read as plain text. These files go through the
real OCR path instead: a PNG photo-like receipt, and a PDF that holds only a
picture of the page (no text layer), like a phone scan.

Usage: python scripts/make-demo-receipts.py   (needs Pillow 10.1+)
"""
import os
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

DEMO_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "demo")

PHARMACY = [
    "CITY CARE PHARMACY",
    "12 Station Road",
    "Date: 2026-11-03",
    "",
    "Paracetamol 500mg x2      4.80",
    "Amoxicillin 250mg x1     12.40",
    "Prescription fee          3.00",
    "",
    "Total Due: 20.20",
    "Paid by card",
]

CONCERT = [
    "STARLIGHT ARENA TICKETS",
    "Order 55102",
    "Date: 2026-11-20",
    "",
    "VIP concert ticket x2   180.00",
    "Booking fee              14.50",
    "",
    "Total Due: 194.50",
    "Entertainment - non refundable",
]


def render(lines, size=30, noise=True):
    font = ImageFont.load_default(size=size)
    width, line_h = 900, int(size * 1.6)
    img = Image.new("L", (width, 80 + line_h * len(lines)), color=250)
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        draw.text((50, 40 + i * line_h), line, fill=20, font=font)
    if noise:
        rng = random.Random(7)  # fixed seed so the files do not change between runs
        px = img.load()
        for _ in range(img.width * img.height // 200):
            x, y = rng.randrange(img.width), rng.randrange(img.height)
            px[x, y] = rng.randrange(150, 230)
        img = img.rotate(0.6, fillcolor=250, expand=False).filter(ImageFilter.GaussianBlur(0.6))
    return img


def main():
    render(PHARMACY).save(os.path.join(DEMO_DIR, "pharmacy_receipt.png"), optimize=True)
    # Image-only PDF: Pillow embeds the picture, there is no text layer to extract.
    render(CONCERT).convert("RGB").save(os.path.join(DEMO_DIR, "concert_ticket_scan.pdf"), resolution=150)
    print("wrote demo/pharmacy_receipt.png and demo/concert_ticket_scan.pdf")


if __name__ == "__main__":
    main()

-- The email is profile info copied from Clerk, not who the user is (that is the Clerk user id).
-- A unique email locked people out when an account was made again in Clerk with the same
-- email, or when another account had sent that email first. The plain index stays.
DROP INDEX IF EXISTS "User_email_key";

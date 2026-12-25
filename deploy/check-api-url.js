// Both Vite builds embed this origin. Catch setup errors before publishing.
const value = process.env.VITE_API_URL;
if (!value && !process.env.VERCEL) process.exit(0);
const url = URL.canParse(value) && new URL(value);
if (!url || url.pathname !== "/" || url.search || url.hash ||
    url.username || url.password ||
    !(url.protocol === "https:" || (!process.env.VERCEL && url.protocol === "http:"))) {
  throw new Error("Set VITE_API_URL to the Render HTTPS origin without /api.");
}

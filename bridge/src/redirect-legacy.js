/* Permanent redirect from the old workers.dev hostname to https://ufficio.alexcristeatrading.workers.dev.
   Deployed as the leftover worker named `my-ai-company-office`. No D1, no secrets, no dashboard. */
const DEST = 'https://ufficio.alexcristeatrading.workers.dev';
export default {
  async fetch(req) {
    const src = new URL(req.url);
    const to = new URL(src.pathname + src.search + src.hash, DEST);
    return Response.redirect(to.toString(), 301);
  },
};

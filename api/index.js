// Vercel Function: every /api/* request is rewritten here (see vercel.json).
// The handler is bundled by `pnpm --filter @workspace/api-server run build`.
const mod = require("../artifacts/api-server/dist/vercel.cjs");
module.exports = mod.default || mod;

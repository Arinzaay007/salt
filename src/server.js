// npm start: vendor API, agent and dashboard on one port. State is kept in data/.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startSalt } from "./app.js";
const port = Number(process.env.PORT || 8787);
try {
  const { backend } = await startSalt({ port, dataDir: join(dirname(fileURLToPath(import.meta.url)), "../data") });
  console.log(`Dashboard   http://localhost:${port}`);
  console.log(`Vendor API  http://localhost:${port}/vendor/price`);
  console.log(`Escrow      ${backend === "local" ? "simulated, nothing here is on Stellar" : backend}`);
} catch (error) {
  const inUse = error.code === "EADDRINUSE";
  console.error(inUse ? `Port ${port} is in use. Try another one: PORT=8080 npm start` : `SALT did not start. ${error.message}`);
  process.exit(1);
}
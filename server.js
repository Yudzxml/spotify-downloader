import { buildApp } from "./src/app.js";

const port = (() => {
  const n = Number(process.env.PORT);
  return Number.isFinite(n) && n > 0 ? n : 3000;
})();

const app = buildApp();
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Yudzxml Spotify Downloader berjalan di http://localhost:${port}`);
});

function shutdown(signal) {
  console.log(`Menerima ${signal}, mematikan server...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default server;

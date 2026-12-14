import { copyFile, mkdir } from "node:fs/promises";
await mkdir("public/vendor", {recursive:true});
for (const file of ["qr-scanner.min.js", "qr-scanner-worker.min.js", "LICENSE"]) {
  await copyFile("node_modules/qr-scanner/"+file, "public/vendor/"+file);
}

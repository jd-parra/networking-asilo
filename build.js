import { copyFile, mkdir, readdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("public/vendor", {recursive:true});
for (const file of ["qr-scanner.min.js", "qr-scanner-worker.min.js", "LICENSE"]) {
  await copyFile("node_modules/qr-scanner/"+file, "public/vendor/"+file);
}

// Attendee phones can be old: sources live in web/ and ship transpiled for Chrome 63+.
for (const file of await readdir("web")) {
  if (!file.endsWith(".js")) continue;
  await build({
    entryPoints:["web/"+file], outfile:"public/"+file,
    target:"chrome63", minify:true, logLevel:"warning"
  });
}

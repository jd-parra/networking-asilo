import QrScanner from "./vendor/qr-scanner.min.js";

export function openScanner(onCode) {
  const dialog = document.getElementById("scanner");
  if (dialog.open) return;
  const hint = document.getElementById("scan-hint");
  const input = document.getElementById("qr-file");
  const camera = document.getElementById("camera");
  const reader = new QrScanner(camera, accept, {
    preferredCamera:"environment", maxScansPerSecond:6, returnDetailedScanResult:true,
    calculateScanRegion(video) {
      const size = Math.min(video.videoWidth,video.videoHeight);
      return {x:Math.floor((video.videoWidth-size)/2), y:Math.floor((video.videoHeight-size)/2),
        width:size, height:size, downScaledWidth:512, downScaledHeight:512};
    }
  });
  const events = new AbortController();
  const {signal} = events;
  function accept({data}) {
    if (signal.aborted || !dialog.open) return;
    let link;
    try { link = new URL(data); } catch { /* Ignore arbitrary text. */ }
    const badgePath = /^\/e\/[a-z0-9][a-z0-9-]*\/registro$/.test(link.pathname) ||
      ["/registro", "/participar.html"].includes(link.pathname);
    if (!link || link.origin !== location.origin || !badgePath || !/^#[0-9a-f-]{36}$/.test(link.hash)) {
      hint.textContent = "Usa el QR del gafete de otra persona de este evento.";
      return;
    }
    dialog.close();
    onCode(link.hash.slice(1));
  }

  dialog.addEventListener("close", () => {
    events.abort();
    for (const track of camera.srcObject?.getTracks() ?? []) track.stop();
    reader.destroy();
    input.value = "";
  }, {once:true});
  window.addEventListener("pagehide", () => dialog.close(), {signal});
  document.getElementById("close-scan").onclick = () => dialog.close();
  document.getElementById("choose-qr").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    try {
      accept(await QrScanner.scanImage(file, {returnDetailedScanResult:true}));
    } catch {
      if (!signal.aborted) hint.textContent = "No se detectó el QR. Prueba una foto más clara.";
    }
  };
  hint.textContent = "Centra el QR de la otra persona en el recuadro.";
  dialog.showModal();
  reader.start().catch(() => {
    if (!signal.aborted) hint.textContent = "Permite el acceso a la cámara o elige una foto del QR.";
  });
}

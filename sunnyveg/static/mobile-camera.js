const statusMessage = document.querySelector("#mobileStatus");
const errorMessage = document.querySelector("#mobileError");
const video = document.querySelector("#mobileVideo");
const preview = document.querySelector("#mobileCapturedPreview");
const placeholder = document.querySelector("#mobilePlaceholder");
const startButton = document.querySelector("#startCameraButton");
const captureButton = document.querySelector("#capturePhotoButton");
const retakeButton = document.querySelector("#retakePhotoButton");
const sendButton = document.querySelector("#sendPhotoButton");
const finishButton = document.querySelector("#finishCameraButton");
const photoCount = document.querySelector("#mobilePhotoCount");

let pairing = null;
let cameraStream = null;
let capturedBlob = null;
let capturedPreviewUrl = null;

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  statusMessage.hidden = true;
}

function showStatus(message) {
  statusMessage.textContent = message;
  statusMessage.hidden = false;
  errorMessage.hidden = true;
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
  }
  video.srcObject = null;
}

function updateCameraControls() {
  const maxed = pairing && pairing.imageCount >= pairing.maxImages;
  startButton.hidden = Boolean(cameraStream) || Boolean(capturedBlob) || maxed;
  captureButton.hidden = !cameraStream || Boolean(capturedBlob) || maxed;
  retakeButton.hidden = !capturedBlob;
  sendButton.hidden = !capturedBlob;
  finishButton.hidden = !pairing || pairing.imageCount === 0;
}

async function initializePairing() {
  const url = new URL(window.location.href);
  const token = new URLSearchParams(url.hash.slice(1)).get("token");
  window.history.replaceState(null, "", window.location.pathname);
  if (!token) {
    showError("This pairing link is missing its one-time code. Scan a new QR code from the laptop.");
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    showError("Phone camera access requires the HTTPS VegAI address. Return to the laptop and generate a new QR code after HTTPS is configured.");
    return;
  }
  try {
    const response = await fetch("/api/mobile-pairings/consume", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({token})
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error?.message || `Pairing failed (${response.status})`);
    }
    pairing = {
      pairingId: payload.data.pairing_id,
      mobileToken: payload.data.mobile_token,
      expiresAt: payload.data.expires_at,
      maxImages: payload.data.max_images,
      imageCount: 0
    };
    showStatus("Phone paired. Enable the rear camera when you are ready to take photos.");
    photoCount.textContent = `0 / ${pairing.maxImages} photos sent`;
    updateCameraControls();
  } catch (error) {
    showError(error.message || "Could not connect to the laptop. Scan a new pairing QR code.");
  }
}

async function startCamera() {
  if (!pairing) return;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {facingMode: {ideal: "environment"}}
    });
    video.srcObject = cameraStream;
    video.hidden = false;
    preview.hidden = true;
    placeholder.hidden = true;
    await video.play();
    showStatus("Camera ready. Frame the produce and capture a photo.");
    updateCameraControls();
  } catch (error) {
    showError(error.message || "Could not open the rear camera. Check browser permission and try again.");
    updateCameraControls();
  }
}

function capturePhoto() {
  if (!video.videoWidth || !video.videoHeight) {
    showError("Camera is not ready yet. Wait for the preview and try again.");
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    showError("Could not prepare the camera image.");
    return;
  }
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(blob => {
    if (!blob) {
      showError("Could not capture the camera image. Please try again.");
      return;
    }
    capturedBlob = blob;
    capturedPreviewUrl = URL.createObjectURL(blob);
    preview.src = capturedPreviewUrl;
    preview.hidden = false;
    video.hidden = true;
    showStatus("Review this photo. Retake it or send it to the laptop.");
    updateCameraControls();
  }, "image/jpeg", .85);
}

function discardCapture() {
  capturedBlob = null;
  if (capturedPreviewUrl) {
    URL.revokeObjectURL(capturedPreviewUrl);
    capturedPreviewUrl = null;
  }
  preview.removeAttribute("src");
  preview.hidden = true;
  video.hidden = !cameraStream;
  placeholder.hidden = Boolean(cameraStream);
  updateCameraControls();
}

async function sendPhoto() {
  if (!pairing || !capturedBlob) return;
  sendButton.disabled = true;
  showStatus("Sending the photo securely to the laptop…");
  try {
    const body = new FormData();
    body.append("image", capturedBlob, `mobile-capture-${Date.now()}.jpg`);
    const response = await fetch(`/api/mobile-pairings/${encodeURIComponent(pairing.pairingId)}/images`, {
      method: "POST",
      headers: {Authorization: `Bearer ${pairing.mobileToken}`},
      body
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error?.message || `Upload failed (${response.status})`);
    }
    pairing.imageCount = payload.data.image_count;
    photoCount.textContent = `${pairing.imageCount} / ${pairing.maxImages} photos sent`;
    discardCapture();
    if (pairing.imageCount >= pairing.maxImages) {
      stopCamera();
      showStatus("All available photo slots are sent. Return to the laptop to review and start AI inspection.");
    } else {
      showStatus("Photo sent. Capture another photo or finish and return to the laptop.");
    }
  } catch (error) {
    showError(error.message || "Could not send this photo. Check the connection and try again.");
  } finally {
    sendButton.disabled = false;
    updateCameraControls();
  }
}

startButton.addEventListener("click", startCamera);
captureButton.addEventListener("click", capturePhoto);
retakeButton.addEventListener("click", () => {
  discardCapture();
  showStatus("Retake the photo when ready.");
});
sendButton.addEventListener("click", sendPhoto);
finishButton.addEventListener("click", () => {
  stopCamera();
  showStatus("Photos are on the laptop. Return there and press Start inspection to run the AI analysis.");
  updateCameraControls();
});
window.addEventListener("pagehide", stopCamera);

initializePairing();

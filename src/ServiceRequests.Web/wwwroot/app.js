import { addSavedRow, selectField } from "./sheet.js";
import { isValidRequestId, trim, validate } from "./validation.js";

const FIELDS = ["name", "email", "service", "description"];
// How long the browser waits for the server before giving up on a submission.
const REQUEST_TIMEOUT_MS = 30_000;

const form = document.getElementById("request-form");
const submitButton = document.getElementById("submit-button");
const statusMessage = document.getElementById("form-status");
const alertMessage = document.getElementById("form-alert");
const submitLabel = submitButton.textContent;
const SAFE_TO_SEND_AGAIN = "Sayfayı yenilemeden, aynı bilgilerle yeniden gönderirseniz ikinci bir kayıt oluşmaz.";
let isSubmitting = false;

// The keys of the requests the server hasn't confirmed, by their content. The same
// content is sent with the same key again, so the server doesn't store it twice.
const unconfirmedKeys = new Map();

function keyFor(content) {
  if (!unconfirmedKeys.has(content)) unconfirmedKeys.set(content, randomKey());
  return unconfirmedKeys.get(content);
}

/** 16 random bytes. crypto.randomUUID() is shorter, but browsers have it on HTTPS and localhost only. */
function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const readValues = () => Object.fromEntries(FIELDS.map((field) => [field, form.elements[field].value]));

function showFieldError(field, message) {
  const input = form.elements[field];
  const errorElement = document.getElementById(`${field}-error`);
  errorElement.textContent = message ?? "";
  errorElement.hidden = !message;
  if (message) {
    input.setAttribute("aria-invalid", "true");
  } else {
    input.removeAttribute("aria-invalid");
  }
  paintCell(field);
}

/** Pink for a reported error, green for a value that would be accepted, otherwise yellow. */
function paintCell(field) {
  const input = form.elements[field];
  const isBad = input.hasAttribute("aria-invalid");
  const isGood = !isBad && !validate(readValues())[field];
  input.closest(".cell").classList.toggle("is-bad", isBad);
  input.closest(".cell").classList.toggle("is-good", isGood);
}

function showFieldErrors(errors) {
  for (const field of FIELDS) {
    showFieldError(field, errors[field]);
  }
}

/** Moves focus to the first field with an error; returns false if there is none. */
function focusFirstInvalid(errors) {
  const field = FIELDS.find((name) => errors[name]);
  if (!field) return false;
  form.elements[field].focus();
  return true;
}

// The alert shown while fields are marked invalid. It is cleared once no field
// is marked any more; every other alert stays until the next submit.
const VALIDATION_SUMMARY = "Lütfen işaretli alanları düzeltin.";
let alertIsValidationSummary = false;

/** Shows one message: "status" for progress and success, "alert" for problems. */
function showMessage(kind, text) {
  statusMessage.textContent = kind === "status" ? text : "";
  alertMessage.textContent = kind === "alert" ? text : "";
  alertIsValidationSummary = false;
}

function showValidationSummary() {
  showMessage("alert", VALIDATION_SUMMARY);
  alertIsValidationSummary = true;
}

function clearValidationSummaryIfResolved() {
  const anyFieldMarked = FIELDS.some((name) => form.elements[name].hasAttribute("aria-invalid"));
  if (alertIsValidationSummary && !anyFieldMarked) {
    showMessage("alert", "");
  }
}

function setSubmitting(value) {
  isSubmitting = value;
  // Lock the fields as well as the button: anything typed while waiting would
  // not be part of the request and would be lost when the form resets.
  for (const field of FIELDS) {
    form.elements[field].disabled = value;
  }
  submitButton.disabled = value;
  submitButton.textContent = value ? "Kaydediliyor…" : submitLabel;
  form.setAttribute("aria-busy", String(value));
}

function firstErrorPerField(serverErrors) {
  return Object.fromEntries(
    FIELDS.filter((field) => Array.isArray(serverErrors[field]) && serverErrors[field].length > 0)
      .map((field) => [field, String(serverErrors[field][0])]),
  );
}

// Seconds from a Retry-After header such as "60"; null if missing or not a number.
function retryAfterSeconds(response) {
  const seconds = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

// Sends the request exactly once. Whether to send it again is up to the visitor.
// After REQUEST_TIMEOUT_MS the browser stops waiting; the server may still finish.
async function sendRequest(content, key) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", "Idempotency-Key": key },
        body: content,
        signal: controller.signal,
      });
    } catch {
      return { outcome: controller.signal.aborted ? "timeout" : "network-error" };
    }

    let body = null;
    try {
      body = await response.json();
    } catch {
      // The timeout can also fire while the body is still arriving.
      if (controller.signal.aborted) return { outcome: "timeout" };
    }

    // Success requires both the 201 status and a well-formed requestId.
    if (response.status === 201 && isValidRequestId(body?.requestId)) {
      return { outcome: "saved", requestId: body.requestId, createdAt: body.createdAt };
    }
    if (response.status === 400 && body?.errors) {
      return { outcome: "invalid", errors: firstErrorPerField(body.errors) };
    }
    if (response.status === 429) {
      return { outcome: "rate-limited", retryAfter: retryAfterSeconds(response) };
    }
    if (response.status === 413) {
      return { outcome: "too-large" };
    }
    return { outcome: "failed", status: response.status, title: typeof body?.title === "string" ? body.title : null };
  } finally {
    clearTimeout(timeout);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isSubmitting) return;

  const values = readValues();
  const errors = validate(values);
  showFieldErrors(errors);
  if (Object.keys(errors).length > 0) {
    showValidationSummary();
    focusFirstInvalid(errors);
    return;
  }

  // Trimmed as on the server, so a space more or less doesn't make it another request.
  const request = Object.fromEntries(FIELDS.map((field) => [field, trim(values[field])]));
  const content = JSON.stringify(request);

  setSubmitting(true);
  showMessage("status", "Talebiniz kaydediliyor…");
  let result;
  try {
    result = await sendRequest(content, keyFor(content));
  } finally {
    setSubmitting(false);
  }

  // Except after success, the entered values stay in the form.
  switch (result.outcome) {
    case "saved":
      // From now on the same text is a new request.
      unconfirmedKeys.delete(content);
      addSavedRow({
        ...request,
        service: form.elements.service.selectedOptions[0].textContent,
        createdAt: result.createdAt,
        requestId: result.requestId,
      });
      form.reset();
      FIELDS.forEach(paintCell);
      selectField(form.elements.name);
      showMessage("status", `Talebiniz kaydedildi. Talep numaranız: ${result.requestId}. Yeni satır yukarıda, sayfayı yenileyince ekrandan gider.`);
      statusMessage.focus();
      form.scrollIntoView({ block: "nearest" });
      break;
    case "invalid":
      showFieldErrors(result.errors);
      showValidationSummary();
      if (!focusFirstInvalid(result.errors)) alertMessage.focus();
      break;
    case "network-error":
      // The request may or may not have reached the server, so do not claim either.
      showMessage(
        "alert",
        "Sunucuya ulaşılamadı veya yanıt alınamadı. Talebinizin kaydedilip kaydedilmediğini doğrulayamıyoruz. " +
        `Bilgileriniz formda duruyor. ${SAFE_TO_SEND_AGAIN}`,
      );
      alertMessage.focus();
      break;
    case "timeout":
      // Giving up in the browser does not cancel the request on the server.
      showMessage(
        "alert",
        `Sunucudan ${REQUEST_TIMEOUT_MS / 1000} saniye içinde yanıt alınamadı. ` +
        "Talebinizin kaydedilip kaydedilmediğini bilmiyoruz. " +
        `Bilgileriniz formda duruyor. ${SAFE_TO_SEND_AGAIN}`,
      );
      alertMessage.focus();
      break;
    case "rate-limited":
      // 429 comes from the rate limiter before the request is handled. Nothing was saved
      // this time, but an earlier try of the same request may have been.
      showMessage(
        "alert",
        "Kısa sürede çok fazla talep gönderildi, bu gönderim işlenmedi. " +
        (result.retryAfter ? `Lütfen yaklaşık ${result.retryAfter} saniye bekleyin. ` : "Lütfen biraz bekleyin. ") +
        "Sayfayı yenilemeden aynı bilgilerle tekrar deneyin.",
      );
      alertMessage.focus();
      break;
    case "too-large":
      // Like 429, this says nothing about an earlier try.
      showMessage(
        "alert",
        "Bu gönderim boyut sınırını aştı. Açıklamayı kısaltırsanız yeni bir talep göndermiş olursunuz.",
      );
      alertMessage.focus();
      break;
    default: {
      // Only a 4xx says that nothing was saved, so only its own text is enough.
      // Any other answer may come from something in front of the server.
      const isRefused = result.status >= 400 && result.status < 500;
      showMessage(
        "alert",
        (isRefused && result.title) ||
        `Sunucudan beklenmeyen bir yanıt alındı (HTTP ${result.status}). ` +
        `Talebinizin kaydedilip kaydedilmediğini doğrulayamıyoruz. ${SAFE_TO_SEND_AGAIN}`,
      );
      alertMessage.focus();
    }
  }
});

// While typing, a cell turns green as soon as its value is acceptable, but an
// error is reported only after leaving the cell or trying to save. Once an error
// is shown, it is checked again on every change; when the last marked field is
// fixed, the validation summary goes away as well.
form.addEventListener("input", (event) => {
  const field = event.target.name;
  if (!FIELDS.includes(field)) return;

  selectField(event.target);
  if (!event.target.hasAttribute("aria-invalid")) {
    paintCell(field);
    return;
  }

  showFieldError(field, validate(readValues())[field]);
  clearValidationSummaryIfResolved();
});

// The whole cell is the field, also below a single line of text.
form.addEventListener("click", (event) => {
  if (event.target.matches(".cell-input")) event.target.querySelector("input, select, textarea").focus();
});

form.addEventListener("focusin", (event) => {
  if (FIELDS.includes(event.target.name)) selectField(event.target);
});

// Pressing the button checks every field anyway. Reporting the error of the
// field being left would move the button away from under the pointer.
let isPressingSubmit = false;
submitButton.addEventListener("pointerdown", () => {
  isPressingSubmit = true;
});
// A touch that turns into scrolling ends with pointercancel, switching to another
// window with blur. Neither of them brings a pointerup.
for (const end of ["pointerup", "pointercancel", "blur"]) {
  addEventListener(end, () => {
    isPressingSubmit = false;
  });
}
form.addEventListener("focusout", (event) => {
  const field = event.target.name;
  if (isPressingSubmit || isSubmitting || !FIELDS.includes(field) || trim(event.target.value) === "") return;
  showFieldError(field, validate(readValues())[field]);
});

// "Bunu seç" in the table of services fills in the service cell.
for (const link of document.querySelectorAll("[data-service]")) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    form.elements.service.value = link.dataset.service;
    showFieldError("service", null);
    clearValidationSummaryIfResolved();
    form.elements.service.focus();
  });
}

// The browser may restore earlier values when the page is reloaded.
for (const field of FIELDS) {
  if (form.elements[field].value) paintCell(field);
}
selectField(form.elements.name);

// Everything above is in place, so the button may work now.
document.getElementById("form-wait").remove();
submitButton.disabled = false;

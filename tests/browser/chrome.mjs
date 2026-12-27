// Drives a real Chrome over its own debugging protocol, so the tests need no package.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const PLACES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

/** Asks again and again until the answer is something, for ten seconds at most. */
export async function until(ask, what) {
  for (let i = 0; i < 100; i++) {
    const answer = await ask();
    if (answer) return answer;
    await wait(100);
  }
  throw new Error(`Waited ten seconds for ${what}.`);
}

export async function openChrome() {
  const program = PLACES.find((place) => place && existsSync(place));
  if (!program) throw new Error("Chrome wasn't found. Set CHROME_PATH to where it is.");

  const profile = await mkdtemp(join(tmpdir(), "chrome-"));
  const options = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run"];
  // Without this a Mac may ask for its keychain, which a new profile doesn't have.
  if (process.platform === "darwin") options.push("--use-mock-keychain");
  // Not every server lets Chrome build its sandbox. The only page opened here is our own.
  if (process.env.GITHUB_ACTIONS) options.push("--no-sandbox");
  const chrome = spawn(program, [...options, "about:blank"], { stdio: "ignore" });

  async function quit() {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      const exited = once(chrome, "exit");
      chrome.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }

  try {
    const { send, on, disconnect } = await connect(profile);
    await send("Page.enable");
    await send("Network.enable");
    // Without this every jump inside the page is an animation to wait for.
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    return {
      ...controls(send, on),
      async close() {
        disconnect();
        await quit();
      },
    };
  } catch (error) {
    await quit();
    throw error;
  }
}

/** A connection to the first tab of the Chrome that uses this profile. */
async function connect(profile) {
  const tab = await until(async () => {
    try {
      const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n");
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      return targets.find(({ type }) => type === "page");
    } catch {
      return null; // Chrome is still starting.
    }
  }, "Chrome to start");

  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const unanswered = new Map();
  const listeners = new Map();
  let lastId = 0;

  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (method) {
      listeners.get(method)?.(params);
      return;
    }
    const { resolve, reject } = unanswered.get(id);
    unanswered.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  };
  socket.onclose = () => {
    for (const { reject } of unanswered.values()) reject(new Error("Chrome closed the connection."));
  };

  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        unanswered.set(++lastId, { resolve, reject });
        socket.send(JSON.stringify({ id: lastId, method, params }));
      }),
    on: (method, listener) => listeners.set(method, listener),
    disconnect: () => socket.close(),
  };
}

/** What the tests can do with the page. */
function controls(send, on) {
  /** Runs a function inside the page and returns what it returns. */
  async function run(inPage, ...values) {
    const expression = `(${inPage})(...${JSON.stringify(values)})`;
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  return {
    run,

    resize: (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }),

    /** Requests to these addresses fail as if the connection were lost. */
    block: (...urls) => send("Network.setBlockedURLs", { urls }),

    /** Requests to this address get this answer and never reach the server. The returned list fills up with them. A text is sent as it is. */
    async answer(urlPattern, status, body, headers = {}) {
      const requests = [];
      const answer = {
        responseCode: status,
        responseHeaders: Object.entries({ "Content-Type": "application/json", ...headers }).map(([name, value]) => ({ name, value })),
        body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)).toString("base64"),
      };
      on("Fetch.requestPaused", ({ requestId, request }) => {
        requests.push(request);
        return send("Fetch.fulfillRequest", { requestId, ...answer });
      });
      await send("Fetch.enable", { patterns: [{ urlPattern }] });
      return requests;
    },

    /** Requests to this address are never answered. The returned list fills up with them. */
    async neverAnswer(urlPattern) {
      const requests = [];
      on("Fetch.requestPaused", ({ request }) => requests.push(request));
      await send("Fetch.enable", { patterns: [{ urlPattern }] });
      return requests;
    },

    /** The server gets the next request to this address, but the page doesn't get the answer. The returned list does. */
    async loseTheNextAnswer(urlPattern) {
      const answers = [];
      on("Fetch.requestPaused", async ({ requestId }) => {
        const { body, base64Encoded } = await send("Fetch.getResponseBody", { requestId });
        answers.push(JSON.parse(base64Encoded ? Buffer.from(body, "base64") : body));
        await send("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" });
        await send("Fetch.disable");
      });
      await send("Fetch.enable", { patterns: [{ urlPattern, requestStage: "Response" }] });
      return answers;
    },

    async open(url) {
      const loaded = new Promise((resolve) => on("Page.loadEventFired", resolve));
      const { errorText } = await send("Page.navigate", { url });
      if (errorText) throw new Error(`Chrome couldn't open ${url}: ${errorText}`);
      await loaded;
    },

    /** A real click in the middle of the element, not a call of its click(). */
    async click(selector) {
      const place = await run((selector) => {
        const element = document.querySelector(selector);
        element.scrollIntoView({ block: "center", behavior: "instant" });
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }, selector);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { ...place, type, button: "left", clickCount: 1 });
      }
    },

    write: (text) => send("Input.insertText", { text }),

    async pressEnter() {
      const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
      await send("Input.dispatchKeyEvent", { ...key, type: "keyDown", text: "\r" });
      await send("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
    },
  };
}

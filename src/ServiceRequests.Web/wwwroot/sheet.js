// The spreadsheet around the form: the selection frame, the bar that explains
// the selected cell, the rows added after saving and the tabs at the bottom.
// app.js imports it. If one of the scripts doesn't arrive, the button stays off.
import { enteredLength } from "./validation.js";

const sheet = document.getElementById("talepler");
const scroller = document.getElementById("scroller");
const records = document.getElementById("records");
const entryNumber = document.getElementById("entry-number");
const cursor = document.getElementById("cursor");
const barCell = document.getElementById("bar-cell");
const barText = document.getElementById("bar-text");

let selected = null;

function placeCursor() {
  if (!selected) return;
  const frame = sheet.getBoundingClientRect();
  const cell = selected.getBoundingClientRect();
  // Two pixels larger than the cell, so the frame lies on the grid lines.
  cursor.style.transform = `translate(${cell.left - frame.left - 2}px, ${cell.top - frame.top - 2}px)`;
  cursor.style.width = `${cell.width + 3}px`;
  cursor.style.height = `${cell.height + 3}px`;
  cursor.style.visibility = "visible";
}

function select(cell, column, rowNumber, text) {
  // Glides between cells, but appears in place when the page opens.
  cursor.classList.toggle("is-moving", selected !== null && selected !== cell);
  selected = cell;
  for (const marked of sheet.querySelectorAll(".is-active")) marked.classList.remove("is-active");
  sheet.querySelector(`.letters [data-column="${column}"]`)?.classList.add("is-active");
  rowNumber.classList.add("is-active");
  barCell.textContent = `${column}${rowNumber.textContent.trim()}`;
  barText.textContent = text;
  placeCursor();
}

/** Selects the cell of a form field. The bar shows the field's hint, and the length of a long text. */
export function selectField(input) {
  const cell = input.closest(".cell");
  const hint = document.getElementById(`${input.name}-hint`).textContent;
  const count = input.name === "description" && input.value ? ` Şu an ${enteredLength(input.value)}.` : "";
  select(cell, cell.dataset.column, entryNumber, hint + count);
}

function selectRecord(cell) {
  const row = cell.parentElement;
  const column = "ABCDEF"[[...row.children].indexOf(cell) - 1];
  select(cell, column, row.firstElementChild, cell.textContent.replace(/\s+/g, " ").trim());
}

/** Adds a saved request above the form, which moves on to the next row number. */
export function addSavedRow({ createdAt, name, email, service, description, requestId }) {
  const row = document.createElement("tr");
  row.className = "saved";
  row.setAttribute("role", "row");

  const number = document.createElement("th");
  number.className = "row-number";
  number.scope = "row";
  number.setAttribute("role", "rowheader");
  number.textContent = entryNumber.textContent;
  row.append(number);

  for (const value of [formatTime(createdAt), name, email, service, description, requestId]) {
    const cell = document.createElement("td");
    cell.setAttribute("role", "cell");
    cell.textContent = value;
    row.append(cell);
  }
  row.lastElementChild.className = "request-id";

  records.append(row);
  entryNumber.textContent = String(Number(entryNumber.textContent) + 1);
}

function formatTime(value) {
  const time = new Date(value);
  return Number.isNaN(time.getTime())
    ? ""
    : new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short" }).format(time);
}

const rowsScroll = () => scroller.scrollWidth > scroller.clientWidth;

records.addEventListener("click", (event) => {
  const cell = event.target.closest("td");
  // Where the rows scroll on their own, the frame would not follow them.
  if (cell && !rowsScroll()) selectRecord(cell);
});

// Error messages, new rows and window changes move the cells. Rows that scroll
// must also be reachable with the keyboard; otherwise they need no tab stop.
new ResizeObserver(() => {
  placeCursor();
  if (rowsScroll()) scroller.tabIndex = 0;
  else scroller.removeAttribute("tabindex");
}).observe(sheet);
document.fonts?.ready.then(placeCursor);
document.documentElement.classList.add("has-cursor");

// Marks the tab of the section right below the bar, which is where its tab takes it.
const tabs = new Map([...document.querySelectorAll(".tabs a")].map((tab) => [document.querySelector(tab.hash), tab]));
const sections = [...tabs.keys()];

function currentSection() {
  const page = document.documentElement;
  const line = parseFloat(getComputedStyle(page).scrollPaddingTop) + 1;
  const isBelowLine = (section) => section.getBoundingClientRect().top > line;

  // At the end of the page the last sections can't get up to that line any more.
  if (scrollY + innerHeight >= page.scrollHeight - 1) {
    const asked = sections.find((section) => isBelowLine(section) && `#${section.id}` === location.hash);
    if (asked) return asked;
    if (scrollY > 0) return sections.at(-1);
  }
  return sections.findLast((section) => !isBelowLine(section)) ?? sections[0];
}

function markTab() {
  const current = currentSection();
  for (const [section, tab] of tabs) {
    if (section === current) tab.setAttribute("aria-current", "true");
    else tab.removeAttribute("aria-current");
  }
}

for (const change of ["scroll", "resize", "hashchange"]) addEventListener(change, markTab, { passive: true });
markTab();

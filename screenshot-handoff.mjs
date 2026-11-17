// The Mac side of a long post (docs/screenshots.md): the post's page on X (read
// in Chrome with page-text.js) or a screenshot of it → its full text, as a
// comment on its needs-screenshot issue, which the bot posts on its next run
// (after checking it against X itself).
//
//   node screenshot-handoff.mjs <issue> --page <file>          # the page's text (page-text.js's JSON, saved as a file)
//   node screenshot-handoff.mjs <issue> --page <file> --send   # then comment it on the issue
//   node screenshot-handoff.mjs <issue>                        # read the newest screenshot; shows the hidden part, sends nothing
//   node screenshot-handoff.mjs <issue> <image>                # or a given picture
//   node screenshot-handoff.mjs <issue> [<image>] --send       # then comment it on the issue
//   node screenshot-handoff.mjs <issue> [<image>] --link <url> # when the hidden part has a link
//
// Needs only gh (logged in as the repo owner), and tesseract for a screenshot (brew install tesseract).
// X's visible text comes from the issue body; nothing is asked of X.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, basename, join } from "node:path";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { readScreenshot, readPage, readHandoff, HANDOFF, LINK, idIn } from "./live.mjs";

const [n, ...rest] = process.argv.slice(2);
const given = rest[0]?.startsWith("--") ? null : rest[0];
const args = given ? rest.slice(1) : rest;
const send = args.includes("--send");
const link = args.includes("--link") ? args[args.indexOf("--link") + 1] : null;
const pageFile = args.includes("--page") ? args[args.indexOf("--page") + 1] : null;
const stop = (msg) => (console.error(msg), process.exit(1));
if (!/^\d+$/.test(n ?? "")) stop("usage: node screenshot-handoff.mjs <issue number> [<image> | --page <file>] [--link <url>] [--send]");
if (args.includes("--page") && (!pageFile || pageFile.startsWith("--"))) stop("--page takes the file holding page-text.js's JSON");
if (given && /\.json$/i.test(given)) stop(`${given} looks like page-text.js's JSON: pass it with --page.`);
if (pageFile && (given || link)) stop("--page reads the text and links off the page: leave out the image and --link");
const image = pageFile ? null : given ? findImage(given) : newestScreenshot();
console.log(pageFile ? `Page: ${pageFile}` : `Image: ${image}`);
if (link && !/^https?:\/\/\S+$/.test(link)) stop("--link takes the whole link, starting https://");

const gh = (...a) => execFileSync("gh", a, { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" });
const issue = JSON.parse(gh("issue", "view", n, "--json", "title,body,state,labels"));
const id = idIn(issue.title);
if (!id || !issue.labels.some((l) => l.name === "needs-screenshot")) stop(`#${n} isn't a needs-screenshot issue.`);
if (issue.state !== "OPEN") stop(`#${n} is closed (posted, or skipped).`);
const shown = issue.body.match(/\n~~~text\n([\s\S]*?)\n~~~/)?.[1];
if (!shown) stop(`#${n} has no X text in its body.`);
const partial = { id, text: shown, urls: [] };

// macOS puts a narrow no-break space (U+202F) before AM/PM in screenshot names, so a
// typed name never matches. Leave the image out to take the newest screenshot, or
// type the name with plain spaces and it's matched with any kind of space.
function screenshotFolder() {
  try {
    const dir = execFileSync("defaults", ["read", "com.apple.screencapture", "location"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (dir) return dir.replace(/^~(?=\/|$)/, homedir());
  } catch {} // not set: macOS's default
  return join(homedir(), "Desktop");
}
function newestScreenshot() {
  const dir = screenshotFolder();
  const pics = readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).map((f) => join(dir, f));
  if (!pics.length) stop(`No screenshots in ${dir}; pass the image's path.`);
  return pics.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}
function findImage(path) {
  if (existsSync(path)) return path;
  const dir = dirname(path), plain = (s) => s.replace(/[\s  ]+/g, " ");
  const match = existsSync(dir) && readdirSync(dir).find((f) => plain(f) === plain(basename(path)));
  return match ? join(dir, match) : stop(`No file at ${path}. Leave the image out to use the newest screenshot.`);
}

const read = pageFile ? fromPage() : fromScreenshot();
if (read.problem) stop(`Not usable: ${read.problem}. ${pageFile ? "Reload the post's tab and run page-text.js again, or use a screenshot." : "Take another screenshot — the whole post, from his name down to the time line."}`);
// The same check the bot makes before posting, so a refusal shows up here, not later.
const check = readHandoff(read.text, partial);
if (check.problem) stop(`The bot would refuse this: ${check.problem}.`);

function fromPage() {
  let page;
  try {
    page = JSON.parse(readFileSync(pageFile, "utf8"));
    if (typeof page === "string") page = JSON.parse(page); // saved with its quotes
  } catch {
    stop(`${pageFile} isn't page-text.js's JSON.`);
  }
  if (/\[BLOCKED/.test(JSON.stringify(page))) stop("Part of the page was blocked on its way out of Chrome ([BLOCKED…]); use a screenshot for this one.");
  return readPage(page, partial);
}

function fromScreenshot() {
  let ocr;
  try {
    ocr = execFileSync("tesseract", [image, "-", "--psm", "4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    stop(`tesseract couldn't read ${image} — is it a picture (PNG/JPG)? (brew install tesseract if it's missing)`);
  }
  // tesseract reads a lone capital I as "|" ("| have overcome", 2026-11-03).
  // Only a "|" standing alone as a word (or before 'm, 'll, 've, 'd) changes.
  ocr = ocr.replace(/(^|\s)\|(?=\s|['’](?:m|ll|ve|d)\b)/gm, "$1I");
  let read = readScreenshot(ocr, partial);
  if (read.problem === "link") {
    if (!link) stop("The hidden part has a link, which can't be read off a picture. On X, right-click the link → Copy Link Address, then run this again with --link <url>.");
    read = readScreenshot(ocr.replace(LINK, "LINKHERE"), partial);
    if (read.text) read.text = read.text.replace("LINKHERE", link);
  }
  return read;
}

const hidden = read.text.slice(shown.trimEnd().length).trim();
console.log(`Tweet: https://x.com/Pontifex/status/${id}`);
console.log(hidden ? `Hidden part, from the ${pageFile ? "page" : "picture"}:\n  ${hidden}` : `The ${pageFile ? "page" : "picture"} shows nothing beyond X's text: X's text is the whole post.`);
console.log(`\nFull text:\n${read.text}\n`);

if (!send) {
  console.log("Nothing sent. If that's right, run again with --send.");
  process.exit(0);
}
const body = `${HANDOFF}
Full text of https://x.com/Pontifex/status/${id}, read from ${pageFile ? "the post's page in Chrome" : "a screenshot"} and checked on the Mac. The bot checks it against X again and posts it on its next run (within 30 minutes).

~~~text
${read.text}
~~~`;
execFileSync("gh", ["issue", "comment", n, "--body-file", "-"], { cwd: dirname(fileURLToPath(import.meta.url)), input: body, stdio: ["pipe", "inherit", "inherit"] });
console.log(`Sent to #${n}.`);

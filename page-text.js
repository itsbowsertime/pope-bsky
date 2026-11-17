// Run in the post's own tab on x.com (Claude in Chrome's javascript tool), on
// https://x.com/Pontifex/status/<id>. It returns the post as JSON pieces for
// `node screenshot-handoff.mjs <issue> --page <file>` (docs/screenshots.md).
// Paste the whole file as the code; it returns a JSON string (save it as a
// file for --page). It only reads the page: nothing is clicked or typed.
//
// X's markup as of 2026-11-16: each post is an <article>; its text is the one
// element with a lang attribute; a link shows a shortened address and keeps the
// whole one in its title; emoji are <img alt="🙏">. The post itself is the
// article whose link to /status/<id> reads as its time line ("11:45 AM · Nov 16, 2026").
JSON.stringify(await (async () => {
  const id = location.pathname.match(/^\/Pontifex\/status\/(\d+)/i)?.[1];
  if (!id) return { problem: "this tab isn't a post by @Pontifex" };
  const timeLine = /^\d{1,2}:\d{2}\s*[AP]M\s*·/i;
  let post;
  for (let i = 0; i < 20 && !post; i++) {
    post = [...document.querySelectorAll("article")].find((a) =>
      [...a.querySelectorAll("a")].some((l) => (l.getAttribute("href") ?? "").split("?")[0].endsWith(`/status/${id}`) && timeLine.test(l.textContent.trim())));
    if (!post) await new Promise((r) => setTimeout(r, 500));
  }
  if (!post) return { id, problem: "couldn't find the post on the page (still loading, or X changed its page)" };
  const box = post.querySelectorAll("[lang]");
  if (box.length !== 1) return { id, problem: `expected one text block in the post, found ${box.length}` };
  const parts = [];
  const add = (t) => (typeof parts.at(-1) === "string" ? (parts[parts.length - 1] += t) : parts.push(t));
  (function walk(node) {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) add(n.textContent);
      else if (n.nodeName === "IMG") add(n.alt ?? "");
      else if (n.nodeName === "BR") add("\n");
      else if (n.nodeName === "A" && /^https?:\/\//.test(n.title ?? "")) parts.push({ shown: n.textContent, href: n.title });
      else walk(n);
    }
  })(box[0]);
  const more = [...post.querySelectorAll("a, button, [role=button]")].some((e) => /^show more$/i.test(e.textContent.trim()));
  return { id, parts, more };
})());

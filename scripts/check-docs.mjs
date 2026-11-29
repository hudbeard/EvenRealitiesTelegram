import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const tracked = new Set(execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean));
const docs = [...tracked].filter((name) => name.endsWith(".md") && existsSync(path.join(root, name)));
const anchors = new Map();
const prose = new Map();
const links = /\]\(\s*(?:<([^>\n]+)>|([^\s)]+))/g;
let checked = 0;

for (const doc of docs) {
  const headings = new Set();
  let fence;
  const lines = readFileSync(path.join(root, doc), "utf8").split(/\r?\n/).map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark?.[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = undefined;
      return "";
    }
    if (mark) {
      fence = mark[1];
      return "";
    }
    const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const base = heading[1].toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu, "").replaceAll(" ", "-");
      let slug = base;
      for (let n = 1; headings.has(slug); n++) slug = `${base}-${n}`;
      headings.add(slug);
    }
    return line.replace(/(?<!`)`+[^`]+`+(?!`)/g, "");
  });
  anchors.set(doc, headings);
  prose.set(doc, lines);
}

for (const [doc, lines] of prose) {
  for (const [index, line] of lines.entries()) {
    for (const [, angle, bare] of line.matchAll(links)) {
      const link = angle ?? bare;
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link)) continue;
      const [file, hash] = link.split(/#(.*)/s, 2);
      checked++;
      try {
        const name = decodeURIComponent(file.split("?", 1)[0]);
        const target = !name ? doc : path.normalize(name.startsWith("/") ? name.slice(1) : path.join(path.dirname(doc), name));
        if (!tracked.has(target) || !existsSync(path.join(root, target))) throw new Error("no tracked target");
        if (hash && anchors.has(target) && !anchors.get(target).has(decodeURIComponent(hash))) throw new Error("no heading with that anchor");
      } catch (error) {
        console.error(`${doc}:${index + 1}: ${link}: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
}

if (!process.exitCode) console.log(`Checked ${checked} local links in ${docs.length} Markdown files.`);

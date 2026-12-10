/**
 * Minimal, dependency-free XML reader for SiGML.
 *
 * SiGML is element/attribute-only XML (no mixed text content that matters), so a small
 * tokenizer is enough. Works in browsers, workers, Node and SSR without DOMParser.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export class SigmlSyntaxError extends Error {
  constructor(message: string, readonly offset: number) {
    super(`${message} (at offset ${offset})`);
    this.name = "SigmlSyntaxError";
  }
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e] ?? m;
  });
}

const ATTR_RE = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const lt = source.indexOf("<", i);
    if (lt === -1) break;
    i = lt;
    if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      if (end === -1) throw new SigmlSyntaxError("Unterminated comment", i);
      i = end + 3;
      continue;
    }
    if (source.startsWith("<?", i) || source.startsWith("<!", i)) {
      const end = source.indexOf(">", i);
      if (end === -1) throw new SigmlSyntaxError("Unterminated declaration", i);
      i = end + 1;
      continue;
    }
    const gt = source.indexOf(">", i);
    if (gt === -1) throw new SigmlSyntaxError("Unterminated tag", i);
    const raw = source.slice(i + 1, gt).trim();
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim();
      const top = stack.pop();
      if (!top || top.name !== name) throw new SigmlSyntaxError(`Mismatched </${name}>`, i);
      i = gt + 1;
      continue;
    }
    const selfClosing = raw.endsWith("/");
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameMatch = /^[A-Za-z_:][\w:.-]*/.exec(body);
    if (!nameMatch) throw new SigmlSyntaxError("Bad tag name", i);
    const node: XmlNode = { name: nameMatch[0], attrs: {}, children: [] };
    ATTR_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    const attrSrc = body.slice(nameMatch[0].length);
    while ((m = ATTR_RE.exec(attrSrc))) node.attrs[m[1]] = decode(m[3] ?? m[4] ?? "");
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
    i = gt + 1;
  }
  if (stack.length !== 1) throw new SigmlSyntaxError(`Unclosed <${stack[stack.length - 1].name}>`, n);
  return root;
}

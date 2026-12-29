import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** **bold** → <strong>; everything else is plain text (React escapes it — no HTML is ever injected). */
function bold(text: string, key: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.length > 4 && part.startsWith('**') && part.endsWith('**') ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong> : <Fragment key={`${key}-${i}`}>{part.replace(/\*\*/g, '')}</Fragment>,
  );
}

/** Same-site paths and https URLs only; javascript:, data: and //host stay plain text (as the server render). */
const SAFE_LINK = /^https:\/\/[^\s/\\]+(?:[/?#][^\s]*)?$|^\/(?![/\\])[^\s]*$/i;
const LINK = /\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g;

/** Bold, plus [label](link) when `links` is on (blog articles). A link to a site path stays in the app. */
function inline(text: string, key: string, links = false): ReactNode[] {
  if (!links) return bold(text.replace(LINK, '$1'), key);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const [whole, label, url] = m;
    const at = m.index ?? 0;
    if (at > last) out.push(...bold(text.slice(last, at), `${key}t${last}`));
    if (!SAFE_LINK.test(url)) out.push(...bold(label, `${key}x${at}`));
    else if (url.startsWith('/'))
      out.push(
        <Link key={`${key}l${at}`} to={url}>
          {bold(label, `${key}l${at}`)}
        </Link>,
      );
    else
      out.push(
        <a key={`${key}l${at}`} href={url} target="_blank" rel="noopener noreferrer">
          {bold(label, `${key}l${at}`)}
        </a>,
      );
    last = at + whole.length;
  }
  if (last < text.length) out.push(...bold(text.slice(last), `${key}t${last}`));
  return out;
}

/** One line of text with **bold** and [label](link), for text laid out elsewhere (category guides). */
export function InlineText({ text }: { text: string }) {
  return <>{inline(text, 'i', true)}</>;
}

/**
 * Renders product description text in the format the API serves (server/src/lib/text.ts):
 * paragraphs separated by a blank line, single line breaks kept, "- " list items, "### " sub-headings
 * and **bold**. Works the same for Arabic (RTL) and English. `links` (blog articles) also turns
 * [label](link) into links; elsewhere the label is shown as text.
 */
export function RichText({ text, className = '', links = false }: { text: string; className?: string; links?: boolean }) {
  const blocks: ReactNode[] = [];
  for (const [b, block] of text.split(/\n{2,}/).entries()) {
    let para: string[] = [];
    let list: string[] = [];
    const flushPara = () => {
      if (!para.length) return;
      const lines = para;
      blocks.push(
        <p key={`p${b}-${blocks.length}`}>
          {lines.map((l, i) => (
            <Fragment key={i}>
              {i ? <br /> : null}
              {inline(l, `${b}-${i}`, links)}
            </Fragment>
          ))}
        </p>,
      );
      para = [];
    };
    const flushList = () => {
      if (!list.length) return;
      const items = list;
      blocks.push(
        <ul key={`u${b}-${blocks.length}`}>
          {items.map((l, i) => (
            <li key={i}>{inline(l, `${b}-li${i}`, links)}</li>
          ))}
        </ul>,
      );
      list = [];
    };
    for (const raw of block.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('- ')) {
        flushPara();
        list.push(line.slice(2));
      } else if (/^#{1,6} /.test(line)) {
        flushPara();
        flushList();
        blocks.push(<h3 key={`h${b}-${blocks.length}`}>{inline(line.replace(/^#{1,6} /, ''), `${b}-h`, links)}</h3>);
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara();
    flushList();
  }
  return <div className={`cx-richtext ${className}`}>{blocks}</div>;
}

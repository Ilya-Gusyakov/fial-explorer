import { useEffect, useRef, useState } from "react";

import { readPreview } from "../fs/api";

interface DocxPreviewProps {
  path: string;
}

/**
 * Flows the document blocks into A4-proportioned sheets: each block is
 * appended to the current page and, when the page overflows, moved to the
 * next one. An explicit page break starts a new sheet; a single block taller
 * than a sheet lets that sheet grow instead of clipping its text.
 */
function paginate(container: HTMLDivElement, html: string): void {
  container.replaceChildren();
  const template = document.createElement("template");
  template.innerHTML = html;
  const blocks = Array.from(template.content.childNodes).filter(
    (node) =>
      node.nodeType === Node.ELEMENT_NODE ||
      (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== ""),
  );

  const newPage = (): HTMLDivElement => {
    const page = document.createElement("div");
    page.className = "docx-page";
    container.appendChild(page);
    return page;
  };
  const fits = (page: HTMLDivElement): boolean =>
    page.scrollHeight <= page.clientHeight + 1;

  let page = newPage();
  for (const block of blocks) {
    if (
      block instanceof HTMLElement &&
      block.classList.contains("docx-pagebreak")
    ) {
      page = newPage();
      continue;
    }
    if (page.classList.contains("docx-page--tall")) {
      page = newPage();
    }
    const node = block.cloneNode(true);
    page.appendChild(node);
    if (!fits(page)) {
      if (page.childNodes.length > 1) {
        page.removeChild(node);
        page = newPage();
        page.appendChild(node);
      }
      if (!fits(page)) {
        page.classList.add("docx-page--tall");
      }
    }
  }
  if (page.childNodes.length === 0 && container.childNodes.length > 1) {
    container.removeChild(page);
  }
}

/** Paged preview of a `.docx`: the backend sends a safe HTML fragment. */
export function DocxPreview({ path }: DocxPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHtml(null);
    setError(null);
    readPreview(path)
      .then((content) => {
        if (!cancelled) {
          setHtml(content);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || html === null) {
      return;
    }
    paginate(container, html);
    // A narrower panel fits less text per sheet: re-flow on resize.
    let timer: number | null = null;
    const observer = new ResizeObserver(() => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        timer = null;
        paginate(container, html);
      }, 120);
    });
    observer.observe(container);
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      observer.disconnect();
    };
  }, [html]);

  if (error !== null) {
    return <span className="preview__empty preview__error">{error}</span>;
  }
  if (html === null) {
    return <span className="preview__empty">Читаю…</span>;
  }
  return <div className="docx-pages" ref={containerRef} />;
}

import { createIcons, Minus, Squircle, X, PanelLeftClose, PanelLeftOpen, House, Cog, FolderKanban, ScrollText, ChartPie } from 'lucide';

let observer: MutationObserver | null = null;

export function renderIcons() {
  createIcons({
    nameAttr: 'con',
    icons: {
      Minus,
      Squircle,
      X,
      PanelLeftClose,
      PanelLeftOpen,
      House,
      Cog,
      FolderKanban,
      ScrollText,
      ChartPie
    },
  });
}

/**
 * Call once at bootstrap. Watches for any new <i con="..."> elements
 * and processes them automatically. No more manual calls in updated().
 */
export function startIconWatcher() {
  if (observer) return;

  observer = new MutationObserver((mutations) => {
    let hasNewIcons = false;

    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;
        if (el.matches('i[con]') || el.querySelector('i[con]')) {
          hasNewIcons = true;
          break;
        }
      }
      if (hasNewIcons) break;
    }

    if (hasNewIcons) {
      renderIcons();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  renderIcons();
}

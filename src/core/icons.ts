import { createIcons, Minus, Squircle, X, PanelLeftClose, PanelLeftOpen, House, Cog, FolderKanban, ScrollText, ChartPie } from 'lucide';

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
    }
  });
}
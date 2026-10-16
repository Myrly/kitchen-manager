export type TitlebarIcon = {
  id: string,
  icon: string,
  title: string,
  click: (this: HTMLElement, ev: PointerEvent) => void,
}

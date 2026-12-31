"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Smile, X } from "lucide-react";
import { CHAT_EMOJI, MAMO_STICKERS } from "@/lib/chat-expressions";
import { stickerPublicPath, type AmaraSticker } from "@/lib/amara-stickers";

type Locale = "zh" | "en";

export function StickerPreview({ sticker, locale, onRemove }: {
  sticker: AmaraSticker;
  locale: Locale;
  onRemove: () => void;
}) {
  return (
    <div className="mx-auto mb-2 flex w-full max-w-[720px] justify-end">
      <div className="flex items-center gap-2 rounded-2xl border border-[#ded7cc] bg-[#fffdf8] p-1.5 text-sm text-[#695b51]">
        <img src={stickerPublicPath(sticker)} alt="" width={50} height={50} />
        <span>Mamo · {sticker.label[locale]}</span>
        <button type="button" aria-label={locale === "zh" ? "移除贴纸" : "Remove sticker"} onClick={onRemove}
          className="grid size-10 place-items-center rounded-full hover:bg-[#f4efe7]">
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

export function ChatExpressions({ locale, composer, selected, onInput, onSticker }: {
  locale: Locale;
  composer: RefObject<HTMLTextAreaElement>;
  selected?: string;
  onInput: (value: string) => void;
  onSticker: (sticker: AmaraSticker) => void;
}) {
  const id = useId();
  const picker = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mamo, setMamo] = useState(false);
  const [limit, setLimit] = useState(false);
  const zh = locale === "zh";
  const label = zh ? "Emoji 和 Mamo 表情" : "Emoji and Mamo stickers";

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.type === "focusin" && event.target === composer.current) return;
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      } else if (event.target === composer.current) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, composer]);

  function insert(emoji: string, pointerClick: boolean) {
    const field = composer.current;
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    if (field.value.length - (end - start) + emoji.length > field.maxLength) {
      setLimit(true);
      return;
    }
    // Keep the caret after the entire sequence, including any joiners.
    field.setRangeText(emoji, start, end, "end");
    onInput(field.value);
    // Desktop can keep typing at the caret. Avoid reopening the mobile keyboard.
    if (pointerClick && window.matchMedia("(pointer: fine)").matches) field.focus({ preventScroll: true });
    setLimit(false);
  }

  return (
    <div ref={picker} className="shrink-0">
      <button ref={toggle} type="button" title={label} aria-label={label}
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => { setOpen(!open); setLimit(false); }}
        className="grid h-11 w-10 place-items-center rounded-full text-[#77695c] hover:bg-[#f4efe7] aria-expanded:bg-[#f5e9df] aria-expanded:text-[#963e20]">
        <Smile size={21} strokeWidth={1.7} />
      </button>
      {open && (
        <div id={id} role="group" aria-label={label}
          className="absolute bottom-full right-0 z-10 mb-3 w-[364px] max-w-full overflow-hidden rounded-[22px] border border-[#ded7cc] bg-[#fffdf8] p-2 shadow-[0_8px_32px_rgba(72,48,32,.14)]">
          <div className="mb-1 flex items-center gap-1 border-b border-[#eee6dc] pb-1.5 text-sm text-[#695b51]">
            {["Emoji", "Mamo"].map((name, index) => (
              <button key={name} type="button" aria-pressed={mamo === (index === 1)}
                onClick={() => { setMamo(index === 1); setLimit(false); }}
                className="flex h-10 items-center gap-1.5 rounded-full px-3 font-medium hover:bg-[#f4efe7] aria-pressed:bg-[#f5e9df] aria-pressed:text-[#963e20]">
                {index === 1 ? <img alt="" width={24} height={24} src={stickerPublicPath(MAMO_STICKERS[0])} /> : <Smile size={18} />}
                {name}
              </button>
            ))}
            <button type="button" aria-label={zh ? "收起表情" : "Close picker"}
              onClick={() => { setOpen(false); toggle.current?.focus(); }}
              className="ml-auto grid size-10 place-items-center rounded-full hover:bg-[#f4efe7]">
              <X size={17} />
            </button>
          </div>
          <div key={String(mamo)} className={`grid max-h-[min(264px,38dvh)] overflow-y-auto overscroll-contain ${mamo ? "grid-cols-3" : "grid-cols-8"}`}>
            {mamo ? MAMO_STICKERS.map(item => (
              <button key={item.id} type="button" aria-pressed={selected === item.id}
                onClick={() => { onSticker(item); setOpen(false); toggle.current?.focus(); }}
                className="flex flex-col items-center gap-1 rounded-2xl p-2 text-xs text-[#695b51] hover:bg-[#f4efe7] aria-pressed:bg-[#f5e9df]">
                <img alt="" width={72} height={72} src={stickerPublicPath(item)} draggable={false} />
                {item.label[locale]}
              </button>
            )) : CHAT_EMOJI.map(emoji => (
              <button key={emoji} type="button" onClick={event => insert(emoji, event.detail > 0)}
                className="grid h-11 place-items-center rounded-xl text-2xl hover:bg-[#f4efe7]">
                {emoji}
              </button>
            ))}
          </div>
          {limit && <p role="alert" className="p-2 text-xs text-red-800">{zh ? "剩余字数不足" : "Not enough space for this emoji"}</p>}
        </div>
      )}
    </div>
  );
}

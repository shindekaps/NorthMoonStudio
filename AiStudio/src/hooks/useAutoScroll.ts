import { useState, useRef, useCallback } from "react";

/**
 * Tracks scroll position within the message list container and exposes
 * helpers to smoothly jump to the latest message.
 */
export function useAutoScroll(thresholdPx = 80) {
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const handleScroll = useCallback(() => {
    if (!scrollAreaRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollAreaRef.current;
    const distFromBottom = scrollHeight - (scrollTop + clientHeight);
    setShowScrollBottom(distFromBottom > thresholdPx);
  }, [thresholdPx]);

  const scrollToBottom = useCallback((smooth = true) => {
    if (!scrollAreaRef.current) return;
    scrollAreaRef.current.scrollTo({
      top: scrollAreaRef.current.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  }, []);

  return { scrollAreaRef, showScrollBottom, handleScroll, scrollToBottom };
}

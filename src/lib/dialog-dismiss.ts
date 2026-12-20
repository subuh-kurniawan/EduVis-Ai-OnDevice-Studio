"use client";

import { useCallback, useRef, type PointerEvent, type RefObject } from "react";

export function useDialogBackdropDismiss(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onDismiss: () => void,
) {
  const pointerDownOnBackdropRef = useRef(false);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLDialogElement>) => {
      pointerDownOnBackdropRef.current = e.target === dialogRef.current;
    },
    [dialogRef],
  );

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLDialogElement>) => {
      const shouldDismiss =
        pointerDownOnBackdropRef.current && e.target === dialogRef.current;
      pointerDownOnBackdropRef.current = false;
      if (shouldDismiss) {
        onDismiss();
      }
    },
    [dialogRef, onDismiss],
  );

  return { onPointerDown, onPointerUp };
}

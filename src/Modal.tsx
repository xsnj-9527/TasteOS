import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, close, children, large = false }: {
  title: string, close: () => void, children: ReactNode, large?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={close} className={large ? "large" : ""}
    onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div className="modal-body">
      <button className="icon close" onClick={close} aria-label="关闭"><X /></button>
      {children}
    </div>
  </dialog>
}



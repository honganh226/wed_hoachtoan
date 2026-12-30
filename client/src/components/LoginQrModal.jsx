import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/** Mã QR mở trang đăng nhập, để đưa cho người khác quét bằng điện thoại. Không chứa tài khoản hay mật khẩu. */
export default function LoginQrModal({ isOpen, onClose }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Mã QR đăng nhập" className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 text-center space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Mã QR đăng nhập</h2>
          <button onClick={onClose} aria-label="Đóng" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <img src="/qr-dang-nhap.png" alt="Mã QR mở trang đăng nhập" className="w-full max-h-[65vh] object-contain" />
        <p className="text-xs text-slate-500">Dùng camera điện thoại quét mã để mở trang, sau đó đăng nhập bằng tài khoản được cấp.</p>
      </div>
    </div>
  );
}

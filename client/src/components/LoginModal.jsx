import { useState, useEffect, useRef } from 'react';
import { Lock, User, Eye, EyeOff, Loader2, X, QrCode } from 'lucide-react';
import { useModalEscape } from '../hooks/useModalEscape.js';
import LoginIllustration, { TransportBrand } from './LoginIllustration.jsx';
import LoginQrModal from './LoginQrModal.jsx';
import { loginApi, setAuthToken, setStoredUser } from '../services/api.js';

export default function LoginModal({ isOpen, onClose, onLoginSuccess, currentUser, notice }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [connectionStatus, setConnectionStatus] = useState(null);
  const requestRef = useRef(null);
  const [showQr, setShowQr] = useState(false);
  const [visible, setVisible] = useState(false);
  useModalEscape(Boolean(isOpen && currentUser && !showQr), onClose);

  useEffect(() => {
    setVisible(false);
    setPassword('');
    setError(null);
    setSuccessMsg(null);
    setConnectionStatus(null);
    setLoading(false);
    setShowQr(false);
    return () => requestRef.current?.abort();
  }, [isOpen]);

  if (!isOpen) return null;

  const handleLogin = async e => {
    e.preventDefault();

    if (!username || !password) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu.');
      return;
    }

    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    try {
      setLoading(true);
      setError(null);
      setSuccessMsg(null);

      const res = await loginApi(username, password, { signal: request.signal, onStatus: setConnectionStatus });
      if (request.signal.aborted) return;
      if (res.success) {
        setAuthToken(res.data.token);
        setStoredUser(res.data.user);
        setSuccessMsg('Đăng nhập thành công.');
        setTimeout(() => {
          if (request.signal.aborted) return;
          onLoginSuccess(res.data.user);
          onClose();
        }, 600);
      } else {
        setError(res.error || 'Đăng nhập không thành công.');
      }
    } catch (err) {
      if (!request.signal.aborted) setError(err.message || 'Lỗi kết nối máy chủ.');
    } finally {
      if (requestRef.current === request && !request.signal.aborted) { setLoading(false);setConnectionStatus(null); }
    }
  };

  const form = (
    <form className="ha-login-form" onSubmit={handleLogin}>
      <TransportBrand />
      {currentUser && (
        <button type="button" className="ha-close" aria-label="Đóng" onClick={onClose}><X size={20} /></button>
      )}
      {notice && !error && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {connectionStatus && <p role="status">{connectionStatus}</p>}
      {successMsg && <p role="status">{successMsg}</p>}
      <label htmlFor="username">Tên đăng nhập</label>
      <div className="ha-field">
        <User size={20} />
        <input type="text" id="username" name="username" autoComplete="username"
          autoCapitalize="none" spellCheck={false} autoFocus
          value={username} onChange={e => setUsername(e.target.value)} />
      </div>
      <label htmlFor="password">Mật khẩu</label>
      <div className="ha-field">
        <Lock size={20} />
        <input type={visible ? 'text' : 'password'} id="password" name="password"
          autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
        <button type="button" aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
      <button type="submit" className="ha-primary" disabled={loading || Boolean(successMsg)}>
        {loading && <Loader2 size={20} className="animate-spin" />}
        {loading ? 'Đang đăng nhập…' : 'Đăng nhập'}
      </button>
      <button type="button" className="ha-qr" onClick={() => setShowQr(true)}>
        <QrCode size={20} /> Mã QR đăng nhập
      </button>
      <p>Quên mật khẩu? Liên hệ quản trị viên</p>
    </form>
  );

  return (
    <>
      {currentUser ? (
        <div className="ha-login-overlay" role="dialog" aria-modal="true" aria-label="Đổi tài khoản">
          {form}
        </div>
      ) : (
        <main className="ha-login">
          <LoginIllustration />
          {form}
        </main>
      )}
      <LoginQrModal isOpen={showQr} onClose={() => setShowQr(false)} />
    </>
  );
}

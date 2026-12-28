import React, { useEffect, useState } from 'react';
import { laptopApi } from '../kernel/laptop.js';

export default function LaptopStatus() {
  const [online, setOnline] = useState(false);
  const [command, setCommand] = useState('');
  useEffect(() => {
    const check = () => laptopApi('status').then((s) => setOnline(s.online), () => setOnline(false));
    check();
    const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, []);
  const pair = () =>
    laptopApi('pair', {}).then(
      ({ key }) => setCommand(`powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:CADBOOK_KEY='${key}'; irm https://raw.githubusercontent.com/muhammadalmahdi001/Repo2/main/install.ps1 | iex"`),
      (e) => setCommand(e.message)
    );
  return (
    <div className="note">
      {online ? '● Laptop connected: it does the drawing.' : '○ Laptop not connected: the browser does the drawing.'}{' '}
      <button className="small" onClick={pair}>Set up or update laptop</button>
      {command && <textarea readOnly rows={3} style={{ width: '100%' }} value={command} onFocus={(e) => e.target.select()} />}
    </div>
  );
}

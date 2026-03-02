import React from 'react';
import { useNavigate } from 'react-router-dom';

export default function LogoutButton({ style, className }) {
  const navigate = useNavigate();

  const handleLogout = () => {
    localStorage.removeItem('token');
    navigate('/');
  };

  return (
    <button
      onClick={handleLogout}
      className={className}
      style={{
        backgroundColor: '#EF233C',
        color: 'white',
        border: 'none',
        borderRadius: '8px',
        padding: '10px 14px',
        fontSize: '16px',
        cursor: 'pointer',
        boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
        ...style,
      }}
    >
      🚪 Logout
    </button>
  );
}

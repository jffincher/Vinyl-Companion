'use client';

import React from 'react';

export default function NotFound() {
  return (
    <div style={{ 
      display: 'flex', 
      flexDirection: 'column', 
      alignItems: 'center', 
      justifyContent: 'center', 
      height: '100vh', 
      backgroundColor: '#1e0836', 
      color: '#f3e8ff', 
      fontFamily: 'sans-serif',
      padding: '20px',
      textAlign: 'center'
    }}>
      <h1 style={{ fontSize: '3rem', margin: '0 0 10px 0', fontWeight: '900', color: '#c084fc' }}>404</h1>
      <h2 style={{ fontSize: '1.5rem', margin: '0 0 20px 0', fontWeight: '700' }}>Page Not Found</h2>
      <p style={{ opacity: 0.8, maxWidth: '400px', margin: '0 0 30px 0' }}>The record you are looking for has spun off the turntable.</p>
      <a href="/" style={{ 
        color: '#ffffff', 
        backgroundColor: '#9333ea', 
        padding: '12px 24px', 
        borderRadius: '12px', 
        textDecoration: 'none',
        fontWeight: 'bold'
      }}>Go back home</a>
    </div>
  );
}

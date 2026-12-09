import React, { useState, useEffect } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { auth, db, googleProvider } from './firebase'
import { signInWithPopup } from 'firebase/auth'
import type { User } from 'firebase/auth'
import { doc, setDoc, onSnapshot } from 'firebase/firestore'
import type { Shortcut } from './utils/parser'
import { DEFAULT_SHORTCUTS } from './utils/presets'

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [localNetworkInfo, setLocalNetworkInfo] = useState<{ ip: string, port: number, secret: string } | null>(null)
  const [error, setError] = useState('')
  const [shortcutText, setShortcutText] = useState('')
  const [importCount, setImportCount] = useState(0)
  const [activeTab, setActiveTab] = useState<'pair' | 'shortcuts'>('pair')
  const [savedShortcuts, setSavedShortcuts] = useState<Shortcut[]>(DEFAULT_SHORTCUTS)
  const [newFolder, setNewFolder] = useState('System')
  const [newKeys, setNewKeys] = useState('')
  const [newLabel, setNewLabel] = useState('')

  const [started, setStarted] = useState(false)

  useEffect(() => {
    // Listen for raw network info from main process
    if ((window as any).electronAPI) {
      (window as any).electronAPI.onPairingInfo((info: any) => {
        setLocalNetworkInfo({ ip: info.ip, port: info.port, secret: info.secret })
      })
      if ((window as any).electronAPI.getPairingInfo) {
        (window as any).electronAPI.getPairingInfo().then((info: any) => {
          if (info) setLocalNetworkInfo({ ip: info.ip, port: info.port, secret: info.secret })
        })
      }
    } else {
      // Mock for web preview
      setLocalNetworkInfo({ ip: '192.168.1.100', port: 8080, secret: 'devsecret' })
    }

    const unsubscribe = auth.onAuthStateChanged((u) => {
      setUser(u)
      if (u) setStarted(true)
    })
    return () => unsubscribe()
  }, [])

  const persistShortcuts = async (list: Shortcut[]) => {
    setSavedShortcuts(list);
    if ((window as any).electronAPI && (window as any).electronAPI.syncShortcuts) {
      (window as any).electronAPI.syncShortcuts(list);
    }
    if (user) {
      const shortcutsRef = doc(db, 'users', user.uid, 'config', 'shortcuts');
      await setDoc(shortcutsRef, { list });
    }
  };

  useEffect(() => {
    if (user) {
      const shortcutsRef = doc(db, 'users', user.uid, 'config', 'shortcuts')
      const unsub = onSnapshot(shortcutsRef, (docSnap) => {
        if (docSnap.exists() && Array.isArray(docSnap.data().list) && docSnap.data().list.length > 0) {
          const list = docSnap.data().list;
          setSavedShortcuts(list);
          if ((window as any).electronAPI && (window as any).electronAPI.syncShortcuts) {
            (window as any).electronAPI.syncShortcuts(list);
          }
        } else {
          // Seed default folders (System, YouTube, Spotify, Media) on first run
          setSavedShortcuts(DEFAULT_SHORTCUTS);
          if ((window as any).electronAPI && (window as any).electronAPI.syncShortcuts) {
            (window as any).electronAPI.syncShortcuts(DEFAULT_SHORTCUTS);
          }
          setDoc(shortcutsRef, { list: DEFAULT_SHORTCUTS }).catch((err) =>
            console.error('Failed to seed default shortcuts:', err)
          );
        }
      })
      return () => unsub()
    }
  }, [user])

  const login = () => {
    signInWithPopup(auth, googleProvider).catch(err => {
      console.error(err)
      setError(err.message)
    })
  }

  const handleImport = async () => {
    if (!shortcutText.trim() || !user) return;
    try {
      const { parseSxhkdrc } = await import('./utils/parser');
      const shortcuts = parseSxhkdrc(shortcutText);
      await persistShortcuts(shortcuts);
      setImportCount(shortcuts.length);
      setShortcutText('');
      setTimeout(() => setImportCount(0), 3000);
      setActiveTab('shortcuts'); // Switch to tab to show them
    } catch (e) {
      console.error('Failed to parse or save', e);
    }
  };

  const handleAddShortcut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeys.trim() || !newLabel.trim()) return;
    const item: Shortcut = {
      id: `custom-${Date.now()}`,
      folder: newFolder.trim() || 'System',
      keys: newKeys.trim(),
      command: newLabel.trim(),
    };
    await persistShortcuts([item, ...savedShortcuts]);
    setNewKeys('');
    setNewLabel('');
  };

  const handleDeleteShortcut = async (id: string) => {
    await persistShortcuts(savedShortcuts.filter((s) => s.id !== id));
  };

  const handleResetDefaults = async () => {
    await persistShortcuts(DEFAULT_SHORTCUTS);
  };

  return (
    <div style={{ padding: '40px 20px', fontFamily: '"Arial Black", "Montserrat", sans-serif', textAlign: 'center', backgroundColor: '#092B4F', color: '#B4CBE5', height: '100%', width: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      
      {!started ? (
        <div style={{ marginTop: '80px', maxWidth: '420px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <h1 style={{ fontSize: '3.5rem', fontWeight: 900, letterSpacing: '-0.02em', marginBottom: '24px', color: '#B4CBE5' }}>
            FreeDeck
          </h1>
          <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: '18px', color: '#88A9CD', lineHeight: '1.6', marginBottom: '50px', letterSpacing: '0.01em' }}>
            A profoundly simple way to control your environment. Perfect your workflow with elegance.
          </p>
          <button 
            onClick={() => setStarted(true)}
            style={{ padding: '16px 48px', fontSize: '16px', fontWeight: 800, letterSpacing: '0.02em', cursor: 'pointer', borderRadius: '8px', border: 'none', backgroundColor: '#B4CBE5', color: '#092B4F', transition: 'all 0.2s ease' }}
          >
            Get started
          </button>
        </div>
      ) : !user ? (
        <div style={{ marginTop: '80px', maxWidth: '420px' }}>
          <h2 style={{ fontSize: '2.5rem', fontWeight: 800, marginBottom: '20px', color: '#B4CBE5' }}>
            Verify your identity.
          </h2>
          <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: '16px', color: '#88A9CD', lineHeight: '1.6', marginBottom: '40px' }}>
            Your environment is private. Authenticate to secure your local connection.
          </p>
          <button 
            onClick={login}
            style={{ padding: '16px 32px', fontSize: '15px', fontWeight: 800, cursor: 'pointer', borderRadius: '8px', border: 'none', backgroundColor: '#B4CBE5', color: '#092B4F', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
          >
            <svg style={{ width: '18px', height: '18px', marginRight: '12px' }} viewBox="0 0 24 24">
              <path fill="#092B4F" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#092B4F" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#092B4F" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#092B4F" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            Continue with Google
          </button>
          {error && <p style={{ color: '#ff6b6b', marginTop: '24px', fontSize: '14px', fontFamily: 'system-ui, sans-serif' }}>{error}</p>}
        </div>
      ) : (
        <div style={{ marginTop: '0px', display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', maxWidth: '800px' }}>
          
          <div style={{ display: 'flex', gap: '24px', marginBottom: '32px', borderBottom: '2px solid #14406B', width: '100%', justifyContent: 'center' }}>
            <button 
              onClick={() => setActiveTab('pair')}
              style={{ padding: '12px 24px', background: 'none', border: 'none', borderBottom: activeTab === 'pair' ? '3px solid #B4CBE5' : '3px solid transparent', color: activeTab === 'pair' ? '#B4CBE5' : '#5A80A6', fontWeight: 800, fontSize: '15px', cursor: 'pointer', fontFamily: '"Arial Black", sans-serif' }}
            >
              PAIR DEVICE
            </button>
            <button 
              onClick={() => setActiveTab('shortcuts')}
              style={{ padding: '12px 24px', background: 'none', border: 'none', borderBottom: activeTab === 'shortcuts' ? '3px solid #B4CBE5' : '3px solid transparent', color: activeTab === 'shortcuts' ? '#B4CBE5' : '#5A80A6', fontWeight: 800, fontSize: '15px', cursor: 'pointer', fontFamily: '"Arial Black", sans-serif' }}
            >
              MY SHORTCUTS
            </button>
          </div>

          {activeTab === 'pair' ? (
            <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              {/* Left Column: QR Code */}
              <div style={{ flex: 1, minWidth: '300px', display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '40px' }}>
                <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#88A9CD', letterSpacing: '0.05em', textTransform: 'uppercase', fontWeight: 600 }}>Authenticated as {user.email}</p>
                <h2 style={{ fontSize: '2.5rem', fontWeight: 800, marginTop: '20px', color: '#B4CBE5' }}>
                  Ready to pair.
                </h2>
                <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: '16px', color: '#88A9CD', marginBottom: '40px' }}>Scan this code with the FreeDeck app.</p>
                
                {localNetworkInfo ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ padding: '20px', backgroundColor: '#B4CBE5', borderRadius: '16px', boxShadow: '0 8px 30px rgba(0,0,0,0.2)' }}>
                      <QRCodeSVG 
                        value={JSON.stringify({ ip: localNetworkInfo.ip, port: localNetworkInfo.port, secret: localNetworkInfo.secret })} 
                        size={200}
                        level="Q"
                        bgColor="#B4CBE5"
                        fgColor="#092B4F"
                      />
                    </div>
                    {/* Dev Only helper to copy payload */}
                    <button
                      onClick={() => navigator.clipboard.writeText(JSON.stringify({ ip: localNetworkInfo.ip, port: localNetworkInfo.port, secret: localNetworkInfo.secret }))}
                      style={{ marginTop: '16px', background: 'transparent', border: '1px dashed #14406B', color: '#5A80A6', padding: '6px 12px', borderRadius: '4px', fontSize: '12px', cursor: 'pointer' }}
                    >
                      Copy Dev Payload
                    </button>

                    {/* Manual Connection Info */}
                    <div style={{ marginTop: '14px', textAlign: 'center', backgroundColor: '#051b34', padding: '10px 16px', borderRadius: '8px', border: '1px solid #14406B' }}>
                      <p style={{ margin: 0, fontSize: '13px', color: '#88A9CD', fontFamily: 'system-ui, sans-serif' }}>
                        IP: <strong style={{ color: '#B4CBE5' }}>{localNetworkInfo.ip}:{localNetworkInfo.port}</strong>
                      </p>
                      <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#88A9CD', fontFamily: 'system-ui, sans-serif' }}>
                        Secret: <code style={{ color: '#B4CBE5', backgroundColor: '#092B4F', padding: '2px 6px', borderRadius: '4px' }}>{localNetworkInfo.secret}</code>
                      </p>
                    </div>
                  </div>
                ) : (
                  <p style={{ marginTop: '50px', color: '#5A80A6', fontStyle: 'italic', fontFamily: 'system-ui, sans-serif' }}>Generating secure token...</p>
                )}

                <div style={{ marginTop: '40px', color: '#5A80A6', fontSize: '13px', maxWidth: '320px', lineHeight: '1.5', fontFamily: 'system-ui, sans-serif' }}>
                  <p>Your network identity is completely obscured.</p>
                </div>
              </div>

              {/* Right Column: Linux Shortcut Importer */}
              <div style={{ flex: 1, minWidth: '300px', paddingLeft: '40px', borderLeft: '2px solid #14406B', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left' }}>
                <h3 style={{ fontSize: '1.8rem', fontWeight: 800, marginBottom: '16px', color: '#B4CBE5' }}>
                  Import Config
                </h3>
                <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: '14px', color: '#88A9CD', marginBottom: '24px', lineHeight: '1.5' }}>
                  Paste your Linux config (like <code style={{ backgroundColor: '#051b34', padding: '2px 6px', borderRadius: '4px' }}>sxhkdrc</code>) here. FreeDeck will parse it and sync it to your phone immediately.
                </p>
                
                <textarea 
                  value={shortcutText}
                  onChange={(e) => setShortcutText(e.target.value)}
                  placeholder="super + Return&#10;    alacritty&#10;&#10;super + d&#10;    rofi -show drun"
                  style={{ width: '100%', height: '220px', padding: '16px', borderRadius: '8px', border: '2px solid #14406B', backgroundColor: '#051b34', color: '#B4CBE5', fontFamily: 'monospace', fontSize: '13px', resize: 'none', marginBottom: '16px', outline: 'none' }}
                />
                
                <div style={{ display: 'flex', alignItems: 'center', width: '100%', justifyContent: 'space-between', fontFamily: 'system-ui, sans-serif' }}>
                  <button 
                    onClick={handleImport}
                    disabled={!shortcutText.trim()}
                    style={{ padding: '12px 24px', fontSize: '14px', fontWeight: 800, cursor: shortcutText.trim() ? 'pointer' : 'not-allowed', borderRadius: '8px', border: 'none', backgroundColor: shortcutText.trim() ? '#B4CBE5' : '#14406B', color: shortcutText.trim() ? '#092B4F' : '#5A80A6', transition: 'all 0.2s ease', fontFamily: '"Arial Black", sans-serif' }}
                  >
                    Import to Phone
                  </button>
                  {importCount > 0 && <span style={{ color: '#4CAF50', fontSize: '14px', fontWeight: 700 }}>✓ Imported {importCount} bindings!</span>}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ width: '100%', textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
                <h3 style={{ fontSize: '2rem', fontWeight: 800, color: '#B4CBE5', margin: 0 }}>
                  My Shortcuts
                </h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <button
                    onClick={handleResetDefaults}
                    style={{ fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#B4CBE5', backgroundColor: '#051b34', border: '1px solid #14406B', padding: '6px 14px', borderRadius: '20px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Load Default Deck
                  </button>
                  <span style={{ fontFamily: 'system-ui, sans-serif', fontSize: '14px', color: '#092B4F', backgroundColor: '#B4CBE5', padding: '4px 12px', borderRadius: '20px', fontWeight: 700 }}>
                    {savedShortcuts.length} total
                  </span>
                </div>
              </div>

              <form onSubmit={handleAddShortcut} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '24px', backgroundColor: '#051b34', padding: '16px', borderRadius: '8px', border: '2px solid #14406B', fontFamily: 'system-ui, sans-serif' }}>
                <input
                  value={newFolder}
                  onChange={(e) => setNewFolder(e.target.value)}
                  placeholder="Folder (e.g. YouTube)"
                  style={{ flex: '1 1 130px', padding: '10px 12px', borderRadius: '6px', border: '1px solid #14406B', backgroundColor: '#092B4F', color: '#B4CBE5', fontSize: '14px' }}
                />
                <input
                  value={newKeys}
                  onChange={(e) => setNewKeys(e.target.value)}
                  placeholder="Keys (e.g. Alt + Tab)"
                  style={{ flex: '1 1 160px', padding: '10px 12px', borderRadius: '6px', border: '1px solid #14406B', backgroundColor: '#092B4F', color: '#B4CBE5', fontSize: '14px' }}
                />
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Button Label (e.g. Switch Window)"
                  style={{ flex: '1 1 180px', padding: '10px 12px', borderRadius: '6px', border: '1px solid #14406B', backgroundColor: '#092B4F', color: '#B4CBE5', fontSize: '14px' }}
                />
                <button
                  type="submit"
                  disabled={!newKeys.trim() || !newLabel.trim()}
                  style={{ padding: '10px 18px', borderRadius: '6px', border: 'none', backgroundColor: newKeys.trim() && newLabel.trim() ? '#B4CBE5' : '#14406B', color: newKeys.trim() && newLabel.trim() ? '#092B4F' : '#5A80A6', fontWeight: 800, cursor: newKeys.trim() && newLabel.trim() ? 'pointer' : 'not-allowed' }}
                >
                  + Add
                </button>
              </form>
              
              {savedShortcuts.length === 0 ? (
                <div style={{ padding: '40px', textAlign: 'center', backgroundColor: '#051b34', borderRadius: '8px', border: '2px dashed #14406B' }}>
                  <p style={{ color: '#5A80A6', fontFamily: 'system-ui, sans-serif' }}>No shortcuts found. Click "Load Default Deck" or add one above.</p>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '16px' }}>
                  {savedShortcuts.map((sc) => (
                    <div key={sc.id} style={{ backgroundColor: '#051b34', padding: '18px', borderRadius: '8px', border: '2px solid #14406B', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', position: 'relative' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                        <div style={{ fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#5A80A6', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
                          Folder: {sc.folder}
                        </div>
                        <button
                          onClick={() => handleDeleteShortcut(sc.id)}
                          title="Remove shortcut"
                          style={{ background: 'none', border: 'none', color: '#ff6b6b', cursor: 'pointer', fontSize: '16px', fontWeight: 800, lineHeight: 1 }}
                        >
                          ×
                        </button>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
                        {sc.keys.split('+').map((k, i) => (
                          <React.Fragment key={i}>
                            <span style={{ backgroundColor: '#B4CBE5', padding: '4px 10px', borderRadius: '6px', fontSize: '13px', fontFamily: 'monospace', color: '#092B4F', fontWeight: 800 }}>
                              {k.trim()}
                            </span>
                            {i < sc.keys.split('+').length - 1 && <span style={{ color: '#5A80A6', fontWeight: 800 }}>+</span>}
                          </React.Fragment>
                        ))}
                      </div>
                      <div style={{ fontSize: '14px', color: '#B4CBE5', fontFamily: 'system-ui, sans-serif', fontWeight: 700, backgroundColor: '#092B4F', padding: '10px', borderRadius: '6px', border: '1px solid #14406B' }}>
                        {sc.command}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default App

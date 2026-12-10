import React, { useState, useEffect, useMemo, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { User } from 'firebase/auth';
import { isFirebaseConfigured, loadFirebaseServices, type FirebaseServices } from './firebase';
import type { Shortcut } from './utils/parser';
import { DEFAULT_SHORTCUTS } from './utils/presets';

const CLOUD_ENABLED_KEY = 'freedeck_cloud_enabled';

interface PairingInfo {
  ip: string;
  port: number;
  secret: string;
  pcName?: string;
}

function getFolderAccent(folder: string): { accent: string; bg: string; border: string } {
  const key = folder.trim().toLowerCase();
  if (key.includes('youtube') || key === 'yt') {
    return { accent: '#FF4E45', bg: '#261015', border: '#7F1D1D' };
  }
  if (key.includes('spotify') || key.includes('music')) {
    return { accent: '#1DB954', bg: '#092416', border: '#14532D' };
  }
  if (key.includes('system') || key.includes('window') || key.includes('tab')) {
    return { accent: '#38BDF8', bg: '#0A223B', border: '#1E4E79' };
  }
  if (key.includes('media')) {
    return { accent: '#A78BFA', bg: '#191334', border: '#4C1D95' };
  }
  return { accent: '#93C5FD', bg: '#061A31', border: '#163D66' };
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const firebaseRef = useRef<FirebaseServices | null>(null);
  const [localNetworkInfo, setLocalNetworkInfo] = useState<PairingInfo | null>(null);
  const [connectedClients, setConnectedClients] = useState(0);
  const [error, setError] = useState('');
  const [shortcutText, setShortcutText] = useState('');
  const [importCount, setImportCount] = useState(0);
  const [activeTab, setActiveTab] = useState<'pair' | 'shortcuts'>('pair');
  const [savedShortcuts, setSavedShortcuts] = useState<Shortcut[]>(DEFAULT_SHORTCUTS);
  const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [copiedPayload, setCopiedPayload] = useState(false);

  const [newFolder, setNewFolder] = useState('System');
  const [newKeys, setNewKeys] = useState('');
  const [newLabel, setNewLabel] = useState('');

  useEffect(() => {
    const api = (window as any).electronAPI;
    let unsubPairing: (() => void) | undefined;
    let unsubShortcuts: (() => void) | undefined;
    let unsubClients: (() => void) | undefined;

    if (api) {
      unsubPairing = api.onPairingInfo?.((info: PairingInfo) => {
        setLocalNetworkInfo(info);
      });
      unsubShortcuts = api.onShortcutsUpdated?.((list: Shortcut[]) => {
        if (Array.isArray(list)) {
          setSavedShortcuts(list);
          const fb = firebaseRef.current;
          if (fb?.auth.currentUser) {
            const shortcutsRef = fb.doc(fb.db, 'users', fb.auth.currentUser.uid, 'config', 'shortcuts');
            fb.setDoc(shortcutsRef, { list }).catch(() => {});
          }
        }
      });
      unsubClients = api.onClientsChanged?.((count: number) => {
        setConnectedClients(count);
      });

      api.getPairingInfo?.().then((info: PairingInfo) => {
        if (info) setLocalNetworkInfo(info);
      });
      api.getShortcuts?.().then((list: Shortcut[]) => {
        if (Array.isArray(list) && list.length > 0) setSavedShortcuts(list);
      });
      api.getClientCount?.().then((count: number) => {
        if (typeof count === 'number') setConnectedClients(count);
      });
    } else {
      setLocalNetworkInfo({ ip: '192.168.1.100', port: 8080, secret: 'devsecret', pcName: 'Web Preview' });
    }

    let unsubscribeAuth: (() => void) | undefined;
    if (isFirebaseConfigured && localStorage.getItem(CLOUD_ENABLED_KEY) === '1') {
      loadFirebaseServices().then((fb) => {
        if (!fb) return;
        firebaseRef.current = fb;
        unsubscribeAuth = fb.auth.onAuthStateChanged((u) => {
          setUser(u);
        });
      });
    }

    return () => {
      unsubscribeAuth?.();
      unsubPairing?.();
      unsubShortcuts?.();
      unsubClients?.();
    };
  }, []);

  useEffect(() => {
    const fb = firebaseRef.current;
    if (!user || !fb) return;
    let cancelled = false;
    let unsubSnapshot: (() => void) | undefined;

    const initCloudSync = async () => {
      const api = (window as any).electronAPI;
      const shortcutsRef = fb.doc(fb.db, 'users', user.uid, 'config', 'shortcuts');
      const hadPendingPhoneChanges = await api?.consumePendingCloudSync?.();

      if (hadPendingPhoneChanges) {
        const localList: Shortcut[] = (await api?.getShortcuts?.()) || [];
        if (!cancelled && Array.isArray(localList) && localList.length > 0) {
          setSavedShortcuts(localList);
          await fb.setDoc(shortcutsRef, { list: localList }).catch(() => {});
        }
      }

      if (cancelled) return;
      unsubSnapshot = fb.onSnapshot(shortcutsRef, (docSnap) => {
        if (docSnap.exists() && Array.isArray(docSnap.data().list) && docSnap.data().list.length > 0) {
          const list = docSnap.data().list as Shortcut[];
          setSavedShortcuts(list);
          api?.syncShortcuts?.(list);
        } else {
          api?.getShortcuts?.().then((localList: Shortcut[]) => {
            const initial = Array.isArray(localList) && localList.length > 0 ? localList : DEFAULT_SHORTCUTS;
            setSavedShortcuts(initial);
            fb.setDoc(shortcutsRef, { list: initial }).catch(() => {});
          });
        }
      });
    };

    void initCloudSync();
    return () => {
      cancelled = true;
      unsubSnapshot?.();
    };
  }, [user]);

  const folderList = useMemo(() => {
    const names = Array.from(new Set(savedShortcuts.map((s) => s.folder || 'General')));
    return ['All', ...names];
  }, [savedShortcuts]);

  const filteredShortcuts = useMemo(() => {
    if (selectedFolder === 'All') return savedShortcuts;
    return savedShortcuts.filter((s) => (s.folder || 'General') === selectedFolder);
  }, [savedShortcuts, selectedFolder]);

  const persistShortcuts = async (list: Shortcut[]) => {
    setSavedShortcuts(list);
    (window as any).electronAPI?.syncShortcuts?.(list);
    const fb = firebaseRef.current;
    if (user && fb) {
      const shortcutsRef = fb.doc(fb.db, 'users', user.uid, 'config', 'shortcuts');
      await fb.setDoc(shortcutsRef, { list });
    }
  };

  const login = async () => {
    if (!isFirebaseConfigured) return;
    setError('');
    try {
      const fb = firebaseRef.current || (await loadFirebaseServices());
      if (!fb) return;
      firebaseRef.current = fb;
      localStorage.setItem(CLOUD_ENABLED_KEY, '1');
      const cred = await fb.signInWithPopup(fb.auth, fb.googleProvider);
      setUser(cred.user);
    } catch (err: any) {
      console.error(err);
      setError(err?.message || 'Google sign-in failed');
    }
  };

  const logout = () => {
    const fb = firebaseRef.current;
    localStorage.removeItem(CLOUD_ENABLED_KEY);
    if (!fb) {
      setUser(null);
      return;
    }
    fb.signOut(fb.auth)
      .then(() => setUser(null))
      .catch((err) => console.error(err));
  };

  const handleRegenerateSecret = async () => {
    const updated = await (window as any).electronAPI?.regenerateSecret?.();
    if (updated) setLocalNetworkInfo(updated);
  };

  const handleImport = async () => {
    if (!shortcutText.trim()) return;
    try {
      const { parseSxhkdrc } = await import('./utils/parser');
      const shortcuts = parseSxhkdrc(shortcutText);
      if (shortcuts.length === 0) return;
      await persistShortcuts([...shortcuts, ...savedShortcuts]);
      setImportCount(shortcuts.length);
      setShortcutText('');
      setTimeout(() => setImportCount(0), 3000);
      setActiveTab('shortcuts');
    } catch (e) {
      console.error('Failed to parse or save', e);
    }
  };

  const handleAddShortcut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeys.trim() || !newLabel.trim()) return;
    const item: Shortcut = {
      id: `pc-${Date.now()}`,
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
    setSelectedFolder('All');
    await persistShortcuts(DEFAULT_SHORTCUTS);
  };

  const qrPayload = localNetworkInfo
    ? JSON.stringify({
        ip: localNetworkInfo.ip,
        port: localNetworkInfo.port,
        secret: localNetworkInfo.secret,
      })
    : '';

  return (
    <div
      style={{
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        backgroundColor: '#07182B',
        color: '#E2EEFA',
        height: '100%',
        width: '100%',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Navigation Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px 28px',
          backgroundColor: '#09203A',
          borderBottom: '1px solid #14365C',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <img
            src="/logo.png"
            alt="FreeDeck"
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              objectFit: 'cover',
            }}
          />
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, letterSpacing: '-0.01em' }}>
              FreeDeck
            </div>
            <div style={{ fontSize: '12px', color: '#7FA2C7' }}>
              {localNetworkInfo?.pcName ? `${localNetworkInfo.pcName} • ` : ''}Port 8080
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          style={{
            display: 'flex',
            backgroundColor: '#051324',
            padding: '4px',
            borderRadius: '10px',
            border: '1px solid #14365C',
            gap: '4px',
          }}
        >
          <button
            onClick={() => setActiveTab('pair')}
            style={{
              padding: '8px 18px',
              borderRadius: '7px',
              border: 'none',
              backgroundColor: activeTab === 'pair' ? '#163D66' : 'transparent',
              color: activeTab === 'pair' ? '#FFFFFF' : '#7FA2C7',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            Pair Device
          </button>
          <button
            onClick={() => setActiveTab('shortcuts')}
            style={{
              padding: '8px 18px',
              borderRadius: '7px',
              border: 'none',
              backgroundColor: activeTab === 'shortcuts' ? '#163D66' : 'transparent',
              color: activeTab === 'shortcuts' ? '#FFFFFF' : '#7FA2C7',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            Deck Studio ({savedShortcuts.length})
          </button>
        </div>

        {/* Status & Optional Cloud Sync */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '6px 12px',
              borderRadius: '20px',
              backgroundColor: connectedClients > 0 ? '#0A2E1F' : '#051324',
              border: `1px solid ${connectedClients > 0 ? '#1DB954' : '#14365C'}`,
              fontSize: '12px',
              fontWeight: 700,
              color: connectedClients > 0 ? '#4ADE80' : '#7FA2C7',
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: connectedClients > 0 ? '#4ADE80' : '#475569',
              }}
            />
            {connectedClients > 0
              ? `${connectedClients} Phone Connected`
              : 'Waiting for Phone'}
          </div>

          {!isFirebaseConfigured ? null : user ? (
            <button
              onClick={logout}
              title={`Signed in as ${user.email}`}
              style={{
                padding: '6px 12px',
                borderRadius: '20px',
                border: '1px solid #14365C',
                backgroundColor: '#051324',
                color: '#93C5FD',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cloud: {user.email?.split('@')[0]} (Sign out)
            </button>
          ) : (
            <button
              onClick={login}
              style={{
                padding: '6px 12px',
                borderRadius: '20px',
                border: '1px solid #1E4E79',
                backgroundColor: '#0A2540',
                color: '#B4CBE5',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Sync with Google
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div
          style={{
            margin: '12px 28px 0',
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: '#3B1219',
            border: '1px solid #FF4E45',
            color: '#FCA5A5',
            fontSize: '13px',
          }}
        >
          Cloud sync notice: {error}
        </div>
      ) : null}

      {/* Main Content */}
      <main style={{ flex: 1, padding: '28px', maxWidth: '1120px', width: '100%', margin: '0 auto' }}>
        {activeTab === 'pair' ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: '24px',
              alignItems: 'start',
            }}
          >
            {/* Left: QR Pairing Card */}
            <div
              style={{
                backgroundColor: '#09203A',
                border: '1px solid #14365C',
                borderRadius: '16px',
                padding: '28px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
              }}
            >
              <h2 style={{ margin: '0 0 6px', fontSize: '24px', fontWeight: 800 }}>
                Scan to Pair
              </h2>
              <p style={{ margin: '0 0 22px', fontSize: '14px', color: '#7FA2C7', lineHeight: 1.5 }}>
                Scan once with FreeDeck on your phone. It saves this PC and reconnects automatically next time.
              </p>

              {localNetworkInfo ? (
                <>
                  <div
                    style={{
                      padding: '18px',
                      backgroundColor: '#E2EEFA',
                      borderRadius: '16px',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
                    }}
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={210}
                      level="Q"
                      bgColor="#E2EEFA"
                      fgColor="#07182B"
                    />
                  </div>

                  <div
                    style={{
                      marginTop: '18px',
                      width: '100%',
                      backgroundColor: '#051324',
                      border: '1px solid #14365C',
                      borderRadius: '10px',
                      padding: '12px 16px',
                      fontSize: '13px',
                      color: '#94B3D6',
                    }}
                  >
                    <div style={{ marginBottom: '4px' }}>
                      Address:{' '}
                      <strong style={{ color: '#FFFFFF' }}>
                        {localNetworkInfo.ip}:{localNetworkInfo.port}
                      </strong>
                    </div>
                    <div>
                      Secret:{' '}
                      <code
                        style={{
                          color: '#38BDF8',
                          backgroundColor: '#09203A',
                          padding: '2px 8px',
                          borderRadius: '4px',
                        }}
                      >
                        {localNetworkInfo.secret}
                      </code>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(qrPayload);
                        setCopiedPayload(true);
                        setTimeout(() => setCopiedPayload(false), 2000);
                      }}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '1px solid #1E4E79',
                        backgroundColor: '#0A2540',
                        color: '#E2EEFA',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {copiedPayload ? '✓ Copied JSON' : 'Copy Pairing JSON'}
                    </button>
                    <button
                      onClick={handleRegenerateSecret}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '1px solid #14365C',
                        backgroundColor: 'transparent',
                        color: '#7FA2C7',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Rotate Secret
                    </button>
                  </div>
                </>
              ) : (
                <p style={{ color: '#7FA2C7', padding: '40px 0' }}>Starting local server...</p>
              )}
            </div>

            {/* Right: Seamless Info & Config Importer */}
            <div
              style={{
                backgroundColor: '#09203A',
                border: '1px solid #14365C',
                borderRadius: '16px',
                padding: '28px',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
              }}
            >
              <div>
                <h3 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 800 }}>
                  Quick Checklist
                </h3>
                <ul style={{ margin: 0, paddingLeft: '18px', color: '#94B3D6', fontSize: '13px', lineHeight: 1.7 }}>
                  <li>Phone and PC are on the same Wi-Fi network.</li>
                  <li>Any shortcuts you add on your phone or here sync live in both directions.</li>
                  <li>Closing this window keeps FreeDeck running quietly in the system tray.</li>
                </ul>
              </div>

              <div style={{ borderTop: '1px solid #14365C', paddingTop: '18px' }}>
                <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 800 }}>
                  Import sxhkdrc Config
                </h3>
                <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#7FA2C7' }}>
                  Optional: paste Linux keybindings to append them to your deck.
                </p>
                <textarea
                  value={shortcutText}
                  onChange={(e) => setShortcutText(e.target.value)}
                  placeholder={'alt + Tab\n    Switch Window\n\nctrl + shift + t\n    Reopen Tab'}
                  style={{
                    width: '100%',
                    height: '150px',
                    padding: '12px',
                    borderRadius: '10px',
                    border: '1px solid #14365C',
                    backgroundColor: '#051324',
                    color: '#E2EEFA',
                    fontFamily: 'monospace',
                    fontSize: '13px',
                    resize: 'vertical',
                    outline: 'none',
                  }}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px' }}>
                  <button
                    onClick={handleImport}
                    disabled={!shortcutText.trim()}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: shortcutText.trim() ? '#38BDF8' : '#14365C',
                      color: shortcutText.trim() ? '#07182B' : '#7FA2C7',
                      fontWeight: 800,
                      fontSize: '13px',
                      cursor: shortcutText.trim() ? 'pointer' : 'not-allowed',
                    }}
                  >
                    Import Bindings
                  </button>
                  {importCount > 0 ? (
                    <span style={{ color: '#4ADE80', fontSize: '13px', fontWeight: 700 }}>
                      ✓ Added {importCount} shortcuts
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div>
            {/* Deck Studio Header + Folder Filter Pills */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                marginBottom: '18px',
              }}
            >
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {folderList.map((folder) => {
                  const isActive = selectedFolder === folder;
                  const theme = folder === 'All' ? { accent: '#38BDF8' } : getFolderAccent(folder);
                  return (
                    <button
                      key={folder}
                      onClick={() => setSelectedFolder(folder)}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '20px',
                        border: `1px solid ${isActive ? theme.accent : '#14365C'}`,
                        backgroundColor: isActive ? '#0F2C4C' : '#09203A',
                        color: isActive ? '#FFFFFF' : '#7FA2C7',
                        fontSize: '13px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {folder}
                    </button>
                  );
                })}
              </div>

              <button
                onClick={handleResetDefaults}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #14365C',
                  backgroundColor: '#09203A',
                  color: '#94B3D6',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Reset to Default Deck
              </button>
            </div>

            {/* Add Shortcut Bar */}
            <form
              onSubmit={handleAddShortcut}
              style={{
                display: 'flex',
                gap: '10px',
                flexWrap: 'wrap',
                marginBottom: '22px',
                backgroundColor: '#09203A',
                padding: '16px',
                borderRadius: '12px',
                border: '1px solid #14365C',
              }}
            >
              <input
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                placeholder="Folder (e.g. YouTube, Spotify)"
                style={{
                  flex: '1 1 150px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #14365C',
                  backgroundColor: '#051324',
                  color: '#E2EEFA',
                  fontSize: '13px',
                }}
              />
              <input
                value={newKeys}
                onChange={(e) => setNewKeys(e.target.value)}
                placeholder="Keys (e.g. Alt + Tab, AudioPlay)"
                style={{
                  flex: '1 1 180px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #14365C',
                  backgroundColor: '#051324',
                  color: '#E2EEFA',
                  fontSize: '13px',
                }}
              />
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Button Label (e.g. Switch Window)"
                style={{
                  flex: '1 1 180px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #14365C',
                  backgroundColor: '#051324',
                  color: '#E2EEFA',
                  fontSize: '13px',
                }}
              />
              <button
                type="submit"
                disabled={!newKeys.trim() || !newLabel.trim()}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: newKeys.trim() && newLabel.trim() ? '#38BDF8' : '#14365C',
                  color: newKeys.trim() && newLabel.trim() ? '#07182B' : '#7FA2C7',
                  fontWeight: 800,
                  fontSize: '13px',
                  cursor: newKeys.trim() && newLabel.trim() ? 'pointer' : 'not-allowed',
                }}
              >
                + Add Button
              </button>
            </form>

            {/* Shortcut Grid */}
            {filteredShortcuts.length === 0 ? (
              <div
                style={{
                  padding: '48px',
                  textAlign: 'center',
                  backgroundColor: '#09203A',
                  borderRadius: '14px',
                  border: '1px dashed #1E4E79',
                  color: '#7FA2C7',
                }}
              >
                No shortcuts in this folder yet. Add one above or from your phone.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                  gap: '14px',
                }}
              >
                {filteredShortcuts.map((sc) => {
                  const theme = getFolderAccent(sc.folder || 'General');
                  return (
                    <div
                      key={sc.id}
                      style={{
                        backgroundColor: theme.bg,
                        padding: '16px',
                        borderRadius: '12px',
                        border: `1px solid ${theme.border}`,
                        borderTop: `4px solid ${theme.accent}`,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '12px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            letterSpacing: '0.06em',
                            color: theme.accent,
                          }}
                        >
                          {sc.folder}
                        </span>
                        <button
                          onClick={() => handleDeleteShortcut(sc.id)}
                          title="Remove shortcut"
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#94A3B8',
                            cursor: 'pointer',
                            fontSize: '16px',
                            lineHeight: 1,
                          }}
                        >
                          ×
                        </button>
                      </div>

                      <div style={{ fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>
                        {sc.command}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {sc.keys.split('+').map((k, i) => (
                          <React.Fragment key={i}>
                            <span
                              style={{
                                backgroundColor: 'rgba(0,0,0,0.35)',
                                border: `1px solid ${theme.border}`,
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '12px',
                                fontFamily: 'monospace',
                                color: theme.accent,
                                fontWeight: 700,
                              }}
                            >
                              {k.trim()}
                            </span>
                            {i < sc.keys.split('+').length - 1 ? (
                              <span style={{ color: '#64748B', fontSize: '12px' }}>+</span>
                            ) : null}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default App;

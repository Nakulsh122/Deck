import React, { useState, useEffect, Component, ErrorInfo, ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  Dimensions,
  TextInput,
  Platform,
  ScrollView,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';

const { width } = Dimensions.get('window');

interface Shortcut {
  id: string;
  keys: string;
  command: string;
  folder: string;
}

interface FolderTheme {
  accent: string;
  bg: string;
  border: string;
  icon: string;
  tag: string;
}

function getFolderTheme(folderName: string): FolderTheme {
  const key = folderName.trim().toLowerCase();
  if (key.includes('youtube') || key === 'yt') {
    return {
      accent: '#FF4E45',
      bg: '#2A0F14',
      border: '#7F1D1D',
      icon: '▶',
      tag: 'VIDEO',
    };
  }
  if (key.includes('spotify') || key.includes('music')) {
    return {
      accent: '#1DB954',
      bg: '#082616',
      border: '#14532D',
      icon: '♫',
      tag: 'AUDIO',
    };
  }
  if (key.includes('system') || key.includes('window') || key.includes('tab')) {
    return {
      accent: '#38BDF8',
      bg: '#0A2540',
      border: '#1E4E79',
      icon: '⚡',
      tag: 'PC',
    };
  }
  if (key.includes('media')) {
    return {
      accent: '#A78BFA',
      bg: '#1A1336',
      border: '#4C1D95',
      icon: '🎛',
      tag: 'MEDIA',
    };
  }
  return {
    accent: '#B4CBE5',
    bg: '#051B34',
    border: '#14406B',
    icon: '📁',
    tag: 'DECK',
  };
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error?.message || 'Unknown error' };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Mobile App Uncaught Error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={styles.container}>
          <StatusBar barStyle="light-content" />
          <View style={styles.content}>
            <Text style={styles.title}>FreeDeck</Text>
            <Text style={[styles.errorText, { marginBottom: 20 }]}>
              An error occurred: {this.state.errorMessage}
            </Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => this.setState({ hasError: false, errorMessage: '' })}
            >
              <Text style={styles.primaryButtonText}>Restart App</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

function MainApp() {
  const [screen, setScreen] = useState<'login' | 'scanner' | 'controller'>('login');
  const [scannerMode, setScannerMode] = useState<'camera' | 'manual'>('camera');
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState('');

  // Manual connection fields
  const [manualIp, setManualIp] = useState('');
  const [manualPort, setManualPort] = useState('8080');
  const [manualSecret, setManualSecret] = useState('');

  const [devQrInput, setDevQrInput] = useState('');
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [folders, setFolders] = useState<{ name: string; count: number }[]>([]);
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [connectedHost, setConnectedHost] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [lastExecutedId, setLastExecutedId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  const connectToPc = (ip: string, port: number, secret: string) => {
    setError('');
    setIsConnecting(true);
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore close errors on stale socket
      }
    }

    let opened = false;
    let authenticated = false;
    let settled = false;

    try {
      const cleanIp = ip.trim();
      const cleanSecret = secret.trim();
      const targetUrl = `ws://${cleanIp}:${port}`;
      const socket = new WebSocket(targetUrl);

      const timeoutId = setTimeout(() => {
        if (!settled && socket.readyState === WebSocket.CONNECTING) {
          settled = true;
          try {
            socket.close();
          } catch {
            // ignore
          }
          setIsConnecting(false);
          setError(`Connection timed out (${targetUrl}). Verify both devices are on the same Wi-Fi.`);
          setScanned(false);
        }
      }, 8000);

      socket.onopen = () => {
        opened = true;
        console.log('Connected to PC. Authenticating...');
        socket.send(JSON.stringify({ type: 'AUTH', secret: cleanSecret }));
      };

      socket.onmessage = (e) => {
        try {
          const cmd = JSON.parse(e.data);
          if (cmd.type === 'AUTH_SUCCESS') {
            authenticated = true;
            settled = true;
            clearTimeout(timeoutId);
            console.log('Authenticated successfully with PC!');
            setConnectedHost(`${cleanIp}:${port}`);
            setActiveFolder(null);
            setStatusFeedback(null);
            setIsConnecting(false);
            setScreen('controller');
            socket.send(JSON.stringify({ type: 'GET_SHORTCUTS' }));
          } else if (cmd.type === 'SHORTCUTS') {
            const list: Shortcut[] = cmd.shortcuts || [];
            setShortcuts(list);
            const fMap: Record<string, number> = {};
            list.forEach((s) => {
              const folderName = s.folder || 'General';
              fMap[folderName] = (fMap[folderName] || 0) + 1;
            });
            setFolders(Object.keys(fMap).map((k) => ({ name: k, count: fMap[k] })));
          } else if (cmd.type === 'EXEC_RESULT') {
            if (cmd.ok) {
              setStatusFeedback({ text: `✓ ${cmd.command || cmd.keys}` });
            } else {
              setStatusFeedback({ text: cmd.error || `Failed: ${cmd.keys}`, isError: true });
            }
          }
        } catch (err: any) {
          console.error('Error handling message from PC:', err);
        }
      };

      socket.onerror = (e: any) => {
        clearTimeout(timeoutId);
        console.error('WebSocket Error:', e);
        if (!settled) {
          settled = true;
          const detail = e?.message ? ` (${e.message})` : '';
          setIsConnecting(false);
          setError(`Connection failed to ${targetUrl}${detail}. Verify PC app is running and on the same Wi-Fi.`);
          setScanned(false);
        }
      };

      socket.onclose = (e: any) => {
        clearTimeout(timeoutId);
        console.log('Disconnected from PC.', e?.code, e?.reason);
        setIsConnecting(false);
        setWs(null);
        if (!settled) {
          settled = true;
          if (opened && !authenticated) {
            setError('Authentication rejected by PC. Rescan the QR code or re-check the Secret token.');
          } else {
            const reason = e?.reason ? ` (${e.reason})` : '';
            setError(`Connection closed before pairing (${targetUrl})${reason}.`);
          }
          setScanned(false);
        }
      };

      setWs(socket);
    } catch (e: any) {
      setIsConnecting(false);
      setError(e.message || 'Failed to initialize WebSocket');
      setScanned(false);
    }
  };

  const processPairingData = (dataString: string) => {
    try {
      const trimmed = dataString.trim();
      const parsed = JSON.parse(trimmed);
      const { ip, port, secret } = parsed;
      if (!ip || !port || !secret) {
        throw new Error('QR payload is missing required network parameters.');
      }
      console.log('Scanned payload:', { ip, port });
      connectToPc(ip, port, secret);
    } catch (e: any) {
      setError('Invalid QR code format. Please scan the code from FreeDeck on your PC.');
      setTimeout(() => setScanned(false), 2500);
    }
  };

  const handleBarCodeScanned = ({ data }: { data: string }) => {
    if (scanned) return;
    setScanned(true);
    processPairingData(data);
  };

  const triggerShortcut = (keys: string, command: string, id?: string) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      if (id) {
        setLastExecutedId(id);
        setTimeout(() => {
          setLastExecutedId((prev) => (prev === id ? null : prev));
        }, 350);
      }
      ws.send(JSON.stringify({ type: 'KEY_PRESS', id, keys, command }));
    } else {
      setStatusFeedback({ text: 'Not connected to PC', isError: true });
    }
  };

  const renderLogin = () => (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <View style={styles.content}>
        <Text style={styles.title}>FreeDeck</Text>
        <Text style={styles.subtitle}>Your environment, simplified.</Text>

        <View style={styles.form}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => {
              setError('');
              setScanned(false);
              setScreen('scanner');
            }}
          >
            <Text style={styles.primaryButtonText}>Pair with PC</Text>
          </TouchableOpacity>
        </View>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </View>
    </SafeAreaView>
  );

  const renderScanner = () => {
    const isWeb = Platform.OS === 'web';
    const hasCamPerm = permission?.granted;

    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Pair Device</Text>
          <Text style={styles.headerSubtitle}>Connect to FreeDeck on your PC</Text>

          {/* Mode Switcher */}
          <View style={styles.tabSwitcher}>
            <TouchableOpacity
              style={[styles.tabButton, scannerMode === 'camera' && styles.tabButtonActive]}
              onPress={() => {
                setError('');
                setScannerMode('camera');
              }}
            >
              <Text style={[styles.tabButtonText, scannerMode === 'camera' && styles.tabButtonTextActive]}>
                Scan QR Code
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabButton, scannerMode === 'manual' && styles.tabButtonActive]}
              onPress={() => {
                setError('');
                setScannerMode('manual');
              }}
            >
              <Text style={[styles.tabButtonText, scannerMode === 'manual' && styles.tabButtonTextActive]}>
                Manual IP
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {scannerMode === 'manual' ? (
          <ScrollView contentContainerStyle={styles.manualContainer}>
            <Text style={styles.manualInstruction}>
              Enter the IP and Secret shown on your PC screen:
            </Text>

            <Text style={styles.inputLabel}>PC IP Address</Text>
            <TextInput
              style={styles.textInputSingle}
              placeholder="e.g. 192.168.1.15"
              placeholderTextColor="#5A80A6"
              value={manualIp}
              onChangeText={setManualIp}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numeric"
            />

            <Text style={styles.inputLabel}>Port</Text>
            <TextInput
              style={styles.textInputSingle}
              placeholder="8080"
              placeholderTextColor="#5A80A6"
              value={manualPort}
              onChangeText={setManualPort}
              keyboardType="numeric"
            />

            <Text style={styles.inputLabel}>Secret Token</Text>
            <TextInput
              style={styles.textInputSingle}
              placeholder="Shown below QR code on PC"
              placeholderTextColor="#5A80A6"
              value={manualSecret}
              onChangeText={setManualSecret}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <TouchableOpacity
              style={[styles.primaryButton, { marginTop: 24 }]}
              disabled={isConnecting}
              onPress={() => {
                if (!manualIp.trim() || !manualSecret.trim()) {
                  setError('Please enter both the IP address and Secret token.');
                  return;
                }
                connectToPc(manualIp, parseInt(manualPort) || 8080, manualSecret);
              }}
            >
              {isConnecting ? (
                <ActivityIndicator color="#092B4F" />
              ) : (
                <Text style={styles.primaryButtonText}>Connect to PC</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <View style={styles.scannerContainer}>
            {isWeb ? (
              <View style={styles.webFallbackContainer}>
                <Text style={styles.webFallbackTitle}>WEB PREVIEW MODE</Text>
                <Text style={styles.webFallbackSubtitle}>
                  Paste the JSON payload generated by the PC FreeDeck app:
                </Text>
                <TextInput
                  style={styles.textInput}
                  placeholder='{"ip": "192.168.1.x", "port": 8080, "secret": "..."}'
                  placeholderTextColor="#5A80A6"
                  multiline
                  value={devQrInput}
                  onChangeText={setDevQrInput}
                />
                <TouchableOpacity
                  style={[styles.primaryButton, { marginTop: 16 }]}
                  onPress={() => processPairingData(devQrInput)}
                >
                  <Text style={styles.primaryButtonText}>Simulate Scan</Text>
                </TouchableOpacity>
              </View>
            ) : !permission ? (
              <View style={styles.centered}>
                <ActivityIndicator size="large" color="#B4CBE5" />
                <Text style={styles.loadingText}>Checking camera...</Text>
              </View>
            ) : !hasCamPerm ? (
              <View style={styles.permissionBox}>
                <Text style={styles.permissionTitle}>Camera Access Required</Text>
                <Text style={styles.permissionSubtitle}>
                  FreeDeck requires camera access to scan the pairing code from your PC.
                </Text>
                <TouchableOpacity style={styles.primaryButton} onPress={requestPermission}>
                  <Text style={styles.primaryButtonText}>Allow Camera Access</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.cameraWrapper}>
                <CameraView
                  facing="back"
                  style={StyleSheet.absoluteFill}
                  barcodeScannerSettings={{
                    barcodeTypes: ['qr'],
                  }}
                  onCameraReady={() => console.log('Camera hardware preview ready')}
                  onMountError={(e) => {
                    console.error('Camera mount error:', e);
                    setError('Camera failed to start: ' + (e?.message || 'hardware error'));
                  }}
                  onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
                />
                <View style={styles.scannerOverlay} pointerEvents="none">
                  <View style={styles.scannerFrame} />
                  <Text style={styles.scannerOverlayText}>
                    {isConnecting ? 'Connecting to PC...' : 'Point camera at PC screen'}
                  </Text>
                </View>
              </View>
            )}
          </View>
        )}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <TouchableOpacity
          style={styles.secondaryButton}
          onPress={() => {
            setError('');
            setScreen('login');
          }}
        >
          <Text style={styles.secondaryButtonText}>Back to Welcome</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  };

  const renderController = () => {
    const visibleShortcuts = activeFolder
      ? shortcuts.filter((s) => (s.folder || 'General') === activeFolder)
      : [];
    const activeTheme = activeFolder ? getFolderTheme(activeFolder) : null;

    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <View>
              <Text style={styles.headerTitle}>FreeDeck</Text>
              <Text style={styles.headerSubtitle}>Connected: {connectedHost}</Text>
            </View>
            <TouchableOpacity
              style={styles.disconnectBadge}
              onPress={() => {
                if (ws) ws.close();
                setScreen('scanner');
              }}
            >
              <Text style={styles.disconnectBadgeText}>Disconnect</Text>
            </TouchableOpacity>
          </View>

          {statusFeedback ? (
            <View
              style={[
                styles.feedbackBanner,
                statusFeedback.isError ? styles.feedbackBannerError : styles.feedbackBannerOk,
              ]}
            >
              <Text
                style={[
                  styles.feedbackBannerText,
                  statusFeedback.isError && { color: '#FCA5A5' },
                ]}
              >
                {statusFeedback.text}
              </Text>
            </View>
          ) : null}
        </View>

        {activeFolder && activeTheme ? (
          <View style={styles.subHeader}>
            <TouchableOpacity onPress={() => setActiveFolder(null)} style={styles.backFolderButton}>
              <Text style={styles.backFolderText}>← Folders</Text>
            </TouchableOpacity>
            <View
              style={[
                styles.activeFolderPill,
                { backgroundColor: activeTheme.bg, borderColor: activeTheme.accent },
              ]}
            >
              <Text style={[styles.activeFolderIcon, { color: activeTheme.accent }]}>
                {activeTheme.icon}
              </Text>
              <Text style={styles.activeFolderName}>{activeFolder}</Text>
            </View>
          </View>
        ) : (
          <View style={styles.quickActionWrap}>
            <TouchableOpacity
              activeOpacity={0.65}
              style={styles.quickAltTabButton}
              onPress={() => triggerShortcut('Alt + Tab', 'Switch Window', 'quick-alt-tab')}
            >
              <Text style={styles.quickAltTabTitle}>⚡ Quick Switch Window</Text>
              <Text style={styles.quickAltTabBadge}>Alt + Tab</Text>
            </TouchableOpacity>
          </View>
        )}

        <ScrollView contentContainerStyle={styles.grid}>
          {!activeFolder ? (
            folders.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyText}>No shortcuts found on PC.</Text>
                <Text style={styles.emptySubtext}>
                  Add shortcuts in the FreeDeck PC app and they will appear here instantly!
                </Text>
              </View>
            ) : (
              folders.map((f, idx) => {
                const theme = getFolderTheme(f.name);
                return (
                  <TouchableOpacity
                    key={idx}
                    activeOpacity={0.7}
                    style={[
                      styles.folderBox,
                      {
                        backgroundColor: theme.bg,
                        borderColor: theme.border,
                        borderTopColor: theme.accent,
                      },
                    ]}
                    onPress={() => setActiveFolder(f.name)}
                  >
                    <View style={styles.folderBoxTop}>
                      <View style={[styles.folderIconCircle, { borderColor: theme.accent }]}>
                        <Text style={[styles.folderIconText, { color: theme.accent }]}>
                          {theme.icon}
                        </Text>
                      </View>
                      <Text style={[styles.folderTag, { color: theme.accent }]}>{theme.tag}</Text>
                    </View>
                    <View>
                      <Text style={styles.folderName} numberOfLines={1}>
                        {f.name}
                      </Text>
                      <Text style={styles.folderDesc}>{f.count} buttons</Text>
                    </View>
                  </TouchableOpacity>
                );
              })
            )
          ) : (
            visibleShortcuts.map((s, idx) => {
              const theme = activeTheme || getFolderTheme(activeFolder);
              const isFlashing = lastExecutedId === s.id;
              return (
                <TouchableOpacity
                  key={s.id || idx}
                  activeOpacity={0.6}
                  style={[
                    styles.shortcutBox,
                    {
                      backgroundColor: theme.bg,
                      borderColor: isFlashing ? '#4ADE80' : theme.border,
                      borderTopColor: isFlashing ? '#4ADE80' : theme.accent,
                    },
                  ]}
                  onPress={() => triggerShortcut(s.keys, s.command, s.id)}
                >
                  <Text style={styles.shortcutLabel} numberOfLines={2}>
                    {s.command}
                  </Text>
                  <View style={[styles.shortcutKeyPill, { borderColor: theme.border }]}>
                    <Text style={[styles.shortcutKeys, { color: theme.accent }]} numberOfLines={1}>
                      {s.keys}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      </SafeAreaView>
    );
  };

  if (screen === 'scanner') return renderScanner();
  if (screen === 'controller') return renderController();
  return renderLogin();
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#092B4F',
    ...(Platform.OS === 'web'
      ? {
          maxWidth: 420,
          marginHorizontal: 'auto' as any,
          width: '100%',
          height: '100vh' as any,
          boxShadow: '0 0 40px rgba(0,0,0,0.5)',
        }
      : {}),
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    padding: 32,
  },
  title: {
    fontFamily: Platform.select({ web: '"Arial Black", "Montserrat", sans-serif', default: undefined }),
    fontSize: 42,
    fontWeight: '900',
    color: '#B4CBE5',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: '#88A9CD',
    marginBottom: 48,
    letterSpacing: 0.5,
  },
  form: {
    width: '100%',
    alignItems: 'center',
  },
  primaryButton: {
    backgroundColor: '#B4CBE5',
    paddingVertical: 16,
    paddingHorizontal: 32,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 320,
    elevation: 4,
  },
  primaryButtonText: {
    color: '#092B4F',
    fontSize: 16,
    fontWeight: '800',
    fontFamily: Platform.select({ web: '"Arial Black", sans-serif', default: undefined }),
  },
  secondaryButton: {
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 16,
  },
  secondaryButtonText: {
    color: '#88A9CD',
    fontSize: 15,
    fontWeight: '700',
  },
  header: {
    padding: 24,
    paddingBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerTitle: {
    fontFamily: Platform.select({ web: '"Arial Black", "Montserrat", sans-serif', default: undefined }),
    fontSize: 28,
    fontWeight: '900',
    color: '#B4CBE5',
  },
  headerSubtitle: {
    fontSize: 14,
    color: '#88A9CD',
    marginTop: 4,
  },
  tabSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#051b34',
    borderRadius: 8,
    padding: 4,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#14406B',
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 6,
  },
  tabButtonActive: {
    backgroundColor: '#14406B',
  },
  tabButtonText: {
    color: '#88A9CD',
    fontSize: 13,
    fontWeight: '700',
  },
  tabButtonTextActive: {
    color: '#B4CBE5',
    fontWeight: '800',
  },
  manualContainer: {
    padding: 24,
  },
  manualInstruction: {
    color: '#88A9CD',
    fontSize: 14,
    marginBottom: 20,
    lineHeight: 20,
  },
  inputLabel: {
    color: '#B4CBE5',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 10,
  },
  textInputSingle: {
    backgroundColor: '#051b34',
    borderWidth: 1,
    borderColor: '#14406B',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#B4CBE5',
    fontSize: 15,
  },
  disconnectBadge: {
    backgroundColor: '#051b34',
    borderWidth: 1,
    borderColor: '#14406B',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
  },
  disconnectBadgeText: {
    color: '#ff6b6b',
    fontSize: 12,
    fontWeight: '700',
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
    marginBottom: 12,
  },
  backFolderButton: {
    marginRight: 12,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#051B34',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#14406B',
  },
  backFolderText: {
    color: '#B4CBE5',
    fontSize: 13,
    fontWeight: '700',
  },
  activeFolderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    gap: 6,
  },
  activeFolderIcon: {
    fontSize: 14,
    fontWeight: '800',
  },
  activeFolderName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  feedbackBanner: {
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  feedbackBannerOk: {
    backgroundColor: '#0A2E1F',
    borderColor: '#1DB954',
  },
  feedbackBannerError: {
    backgroundColor: '#3B1219',
    borderColor: '#FF4E45',
  },
  feedbackBannerText: {
    color: '#86EFAC',
    fontSize: 12,
    fontWeight: '700',
  },
  quickActionWrap: {
    paddingHorizontal: 16,
    marginBottom: 4,
  },
  quickAltTabButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0A2540',
    borderWidth: 1,
    borderColor: '#38BDF8',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  quickAltTabTitle: {
    color: '#E0F2FE',
    fontSize: 15,
    fontWeight: '800',
  },
  quickAltTabBadge: {
    color: '#092B4F',
    backgroundColor: '#38BDF8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    fontSize: 12,
    fontWeight: '900',
  },
  scannerContainer: {
    flex: 1,
    marginHorizontal: 20,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#14406B',
    position: 'relative',
  },
  cameraWrapper: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  scannerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scannerFrame: {
    width: 220,
    height: 220,
    borderWidth: 3,
    borderColor: '#B4CBE5',
    borderRadius: 16,
    backgroundColor: 'transparent',
  },
  scannerOverlayText: {
    color: '#B4CBE5',
    marginTop: 18,
    fontSize: 14,
    fontWeight: '700',
    backgroundColor: 'rgba(9, 43, 79, 0.75)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  webFallbackContainer: {
    flex: 1,
    width: '100%',
    padding: 20,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#051b34',
  },
  webFallbackTitle: {
    color: '#B4CBE5',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 8,
  },
  webFallbackSubtitle: {
    color: '#88A9CD',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 16,
  },
  textInput: {
    width: '100%',
    height: 90,
    backgroundColor: '#092B4F',
    color: '#B4CBE5',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#14406B',
    fontFamily: Platform.select({ web: 'monospace', default: undefined }),
    fontSize: 12,
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#B4CBE5',
    marginTop: 12,
    fontSize: 14,
  },
  permissionBox: {
    padding: 24,
    alignItems: 'center',
  },
  permissionTitle: {
    color: '#B4CBE5',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 8,
    textAlign: 'center',
  },
  permissionSubtitle: {
    color: '#88A9CD',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
  },
  errorText: {
    color: '#ff6b6b',
    textAlign: 'center',
    marginTop: 12,
    marginHorizontal: 20,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 16,
    justifyContent: 'space-between',
  },
  folderBox: {
    width: '48%',
    minHeight: 136,
    padding: 16,
    borderRadius: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderTopWidth: 4,
    justifyContent: 'space-between',
    elevation: 3,
  },
  folderBoxTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  folderIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  folderIconText: {
    fontSize: 18,
    fontWeight: '800',
  },
  folderTag: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  folderName: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  folderDesc: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '600',
  },
  shortcutBox: {
    width: '48%',
    minHeight: 128,
    padding: 16,
    borderRadius: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderTopWidth: 4,
    justifyContent: 'space-between',
    elevation: 3,
  },
  shortcutLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 22,
  },
  shortcutKeyPill: {
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  shortcutKeys: {
    fontSize: 11,
    fontWeight: '800',
  },
  emptyContainer: {
    width: '100%',
    padding: 32,
    alignItems: 'center',
  },
  emptyText: {
    color: '#B4CBE5',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtext: {
    color: '#88A9CD',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
});

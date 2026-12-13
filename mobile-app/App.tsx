import React, { useState, useEffect, useRef, Component, ErrorInfo, ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Pressable,
  TextInput,
  Platform,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  Modal,
  Alert,
  AppState,
  BackHandler,
  Image,
  KeyboardAvoidingView,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Network from 'expo-network';
import { getLocales } from 'expo-localization';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';

const SAVED_PC_STORAGE_KEY = '@freedeck/saved_pc_v1';
const ALTTAB_INTERVAL_STORAGE_KEY = '@freedeck/alttab_interval_v1';
const ALTTAB_SPEED_OPTIONS = [200, 300, 500] as const;

interface Shortcut {
  id: string;
  keys: string;
  command: string;
  folder: string;
}

interface SavedPairing {
  pcId?: string;
  ip: string;
  port: number;
  secret: string;
  pcName?: string;
  endpoints?: string[];
}

interface DiscoveredPc {
  pcId?: string;
  pcName?: string;
  ip: string;
  port: number;
  endpoints?: string[];
}

function normalizeEndpointUrl(raw: string, fallbackPort = 8080): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'wss://');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'ws://');

  const isIpOrLocal =
    /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(trimmed) ||
    /\.local(:\d+)?$/i.test(trimmed);

  if (trimmed.includes(':')) {
    return isIpOrLocal ? `ws://${trimmed}` : `wss://${trimmed}`;
  }
  return isIpOrLocal ? `ws://${trimmed}:${fallbackPort}` : `wss://${trimmed}`;
}

function extractHostFromUrl(url: string): string {
  return url.replace(/^wss?:\/\//i, '').split('/')[0].split(':')[0];
}

function buildCandidateEndpoints(
  primaryIp: string,
  port: number,
  endpoints?: string[]
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (candidate?: string) => {
    if (!candidate) return;
    const normalized = normalizeEndpointUrl(candidate, port);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      ordered.push(normalized);
    }
  };

  add(primaryIp);
  if (Array.isArray(endpoints)) {
    endpoints.forEach(add);
  }
  return ordered;
}

function joinTranscript(prefix: string, transcript: string): string {
  const cleanPrefix = prefix.trim();
  const cleanTranscript = transcript.trim();
  if (!cleanPrefix) return cleanTranscript;
  if (!cleanTranscript) return cleanPrefix;
  return `${cleanPrefix} ${cleanTranscript}`;
}

interface FolderTheme {
  accent: string;
  bg: string;
  border: string;
  icon: string;
  tag: string;
}

const CUSTOM_THEME_PALETTE: FolderTheme[] = [
  { accent: '#F59E0B', bg: '#261B09', border: '#78350F', icon: '★', tag: 'CUSTOM' },
  { accent: '#EC4899', bg: '#280E1E', border: '#831843', icon: '◆', tag: 'CUSTOM' },
  { accent: '#2DD4BF', bg: '#082423', border: '#115E59', icon: '◈', tag: 'CUSTOM' },
  { accent: '#FB923C', bg: '#28160A', border: '#7C2D12', icon: '✦', tag: 'CUSTOM' },
];

function getFolderTheme(folderName: string): FolderTheme {
  const key = folderName.trim().toLowerCase();
  if (key.includes('youtube') || key === 'yt') {
    return { accent: '#FF4E45', bg: '#2A0F14', border: '#7F1D1D', icon: '▶', tag: 'VIDEO' };
  }
  if (key.includes('spotify') || key.includes('music')) {
    return { accent: '#1DB954', bg: '#082616', border: '#14532D', icon: '♫', tag: 'AUDIO' };
  }
  if (key.includes('system') || key.includes('window') || key.includes('tab')) {
    return { accent: '#38BDF8', bg: '#0A2540', border: '#1E4E79', icon: '⚡', tag: 'PC' };
  }
  if (key.includes('media')) {
    return { accent: '#A78BFA', bg: '#1A1336', border: '#4C1D95', icon: '🎛', tag: 'MEDIA' };
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return CUSTOM_THEME_PALETTE[hash % CUSTOM_THEME_PALETTE.length];
}

const QUICK_KEY_PRESETS = [
  { label: 'Alt + Tab', keys: 'Alt + Tab', title: 'Switch Window' },
  { label: 'Ctrl + T', keys: 'Ctrl + T', title: 'New Tab' },
  { label: 'Ctrl + W', keys: 'Ctrl + W', title: 'Close Tab' },
  { label: 'Win + D', keys: 'Win + D', title: 'Show Desktop' },
  { label: 'Play / Pause', keys: 'AudioPlay', title: 'Play / Pause' },
  { label: 'Vol +', keys: 'AudioVolUp', title: 'Volume Up' },
  { label: 'Vol -', keys: 'AudioVolDown', title: 'Volume Down' },
  { label: 'Space', keys: 'Space', title: 'Space' },
  { label: 'F11', keys: 'F11', title: 'Fullscreen' },
];

const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Win'] as const;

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
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<'boot' | 'login' | 'scanner' | 'controller'>('boot');
  const [scannerMode, setScannerMode] = useState<'camera' | 'manual'>('camera');
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState('');

  // Manual & Dev inputs
  const [manualIp, setManualIp] = useState('');
  const [manualPort, setManualPort] = useState('8080');
  const [manualSecret, setManualSecret] = useState('');
  const [devQrInput, setDevQrInput] = useState('');
  const [isScanningWifi, setIsScanningWifi] = useState(false);
  const [discoveredPcs, setDiscoveredPcs] = useState<DiscoveredPc[]>([]);

  // Deck state
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [folders, setFolders] = useState<{ name: string; count: number }[]>([]);
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);

  // Connection state
  const [ws, setWs] = useState<WebSocket | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const savedPairingRef = useRef<SavedPairing | null>(null);
  const connectAttemptIdRef = useRef(0);
  const [connectedHost, setConnectedHost] = useState('');
  const [connectingStatus, setConnectingStatus] = useState('Reconnecting...');
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [lastExecutedId, setLastExecutedId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  // Hold-to-cycle Alt+Tab state
  const [altTabIntervalMs, setAltTabIntervalMs] = useState<number>(300);
  const [isAltTabHolding, setIsAltTabHolding] = useState(false);
  const [altTabStepCount, setAltTabStepCount] = useState(0);
  const altTabTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isAltTabHoldingRef = useRef(false);

  // Bottom voice-to-text bar state
  const [voiceDraft, setVoiceDraft] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isSendingText, setIsSendingText] = useState(false);
  const speechPrefixRef = useRef('');
  const micPressActiveRef = useRef(false);
  const deviceLocale = getLocales()?.[0]?.languageTag || 'en-US';

  // Add shortcut / folder modal state
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [newFolderName, setNewFolderName] = useState('System');
  const [isCreatingNewFolder, setIsCreatingNewFolder] = useState(false);
  const [customFolderInput, setCustomFolderInput] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([]);
  const [mainKeyInput, setMainKeyInput] = useState('');
  const [modalError, setModalError] = useState('');

  const applyShortcutsList = (list: Shortcut[]) => {
    setShortcuts(list);
    const fMap: Record<string, number> = {};
    list.forEach((s) => {
      const folderName = s.folder || 'General';
      fMap[folderName] = (fMap[folderName] || 0) + 1;
    });
    setFolders(Object.keys(fMap).map((k) => ({ name: k, count: fMap[k] })));
  };

  const discoverLocalPcs = async (targetPcId?: string): Promise<DiscoveredPc[]> => {
    if (Platform.OS === 'web') return [];
    try {
      const phoneIp = await Network.getIpAddressAsync();
      if (!phoneIp || phoneIp === '0.0.0.0' || phoneIp === '127.0.0.1') {
        return [];
      }
      const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(phoneIp);
      if (!isPrivateLan) return [];

      const octets = phoneIp.split('.');
      if (octets.length !== 4) return [];
      const prefix = octets.slice(0, 3).join('.');
      const selfOctet = Number(octets[3]);

      const hosts: string[] = [];
      for (let i = 1; i <= 254; i++) {
        if (i !== selfOctet) hosts.push(`${prefix}.${i}`);
      }

      const found: DiscoveredPc[] = [];
      const batchSize = 32;

      for (let i = 0; i < hosts.length; i += batchSize) {
        const batch = hosts.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (candidateIp): Promise<DiscoveredPc | null> => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 480);
            try {
              const res = await fetch(`http://${candidateIp}:8080/health`, {
                signal: controller.signal,
              });
              if (!res.ok) return null;
              const data = await res.json();
              if (data?.app === 'FreeDeck' && data?.ok) {
                return {
                  pcId: data.pcId,
                  pcName: data.pcName,
                  ip: candidateIp,
                  port: Number(data.port) || 8080,
                  endpoints: Array.isArray(data.endpoints) ? data.endpoints : undefined,
                };
              }
              return null;
            } catch {
              return null;
            } finally {
              clearTimeout(timer);
            }
          })
        );

        for (const item of results) {
          if (item) {
            found.push(item);
            if (targetPcId && item.pcId === targetPcId) {
              return found;
            }
          }
        }
      }

      return found;
    } catch {
      return [];
    }
  };

  const handleScanWifiForPcs = async () => {
    setError('');
    setIsScanningWifi(true);
    try {
      const list = await discoverLocalPcs();
      setDiscoveredPcs(list);
      if (list.length === 0) {
        setError('No FreeDeck PC found on this Wi-Fi subnet. Verify PC app is running and port 8080 is allowed.');
      }
    } finally {
      setIsScanningWifi(false);
    }
  };

  const attemptSocketAuth = (
    targetUrl: string,
    secret: string,
    timeoutMs: number
  ): Promise<{
    socket: WebSocket;
    url: string;
    pcName?: string;
    pcId?: string;
    endpoints?: string[];
  }> =>
    new Promise((resolve, reject) => {
      let settled = false;
      let opened = false;

      let socket: WebSocket;
      try {
        socket = new WebSocket(targetUrl);
      } catch (err: any) {
        reject({ authRejected: false, message: err?.message || `Invalid URL: ${targetUrl}` });
        return;
      }

      const cleanup = () => {
        clearTimeout(timer);
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
      };

      const fail = (authRejected: boolean, message: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          socket.close();
        } catch {
          // ignore
        }
        reject({ authRejected, message });
      };

      const timer = setTimeout(() => {
        fail(false, `Timed out connecting to ${targetUrl}`);
      }, timeoutMs);

      socket.onopen = () => {
        opened = true;
        try {
          socket.send(JSON.stringify({ type: 'AUTH', secret }));
        } catch (err: any) {
          fail(false, err?.message || 'Failed to send AUTH');
        }
      };

      socket.onmessage = (e) => {
        try {
          const cmd = JSON.parse(e.data);
          if (cmd.type === 'AUTH_SUCCESS') {
            if (settled) return;
            settled = true;
            cleanup();
            resolve({
              socket,
              url: targetUrl,
              pcName: cmd.pcName,
              pcId: cmd.pcId,
              endpoints: Array.isArray(cmd.endpoints) ? cmd.endpoints : undefined,
            });
          }
        } catch {
          // ignore malformed message during auth
        }
      };

      socket.onerror = (e: any) => {
        const detail = e?.message ? ` (${e.message})` : '';
        fail(false, `Connection failed to ${targetUrl}${detail}`);
      };

      socket.onclose = (e: any) => {
        if (opened && e?.code === 4003) {
          fail(true, 'Pairing secret expired or rejected. Please scan the PC QR code again.');
        } else {
          const reason = e?.reason ? ` (${e.reason})` : '';
          fail(false, `Connection closed (${targetUrl})${reason}`);
        }
      };
    });

  const attachLiveSocketHandlers = (
    socket: WebSocket,
    connectedUrl: string,
    pairingData: SavedPairing
  ) => {
    if (wsRef.current && wsRef.current !== socket) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }
    wsRef.current = socket;
    setWs(socket);

    const displayHost = extractHostFromUrl(connectedUrl);
    const hostLabel = pairingData.pcName ? `${pairingData.pcName} (${displayHost})` : displayHost;
    setConnectedHost(hostLabel);
    setIsConnected(true);
    setIsConnecting(false);
    setStatusFeedback(null);
    setScreen('controller');

    socket.onmessage = (e) => {
      try {
        const cmd = JSON.parse(e.data);
        if (cmd.type === 'SHORTCUTS') {
          applyShortcutsList(cmd.shortcuts || []);
        } else if (cmd.type === 'EXEC_RESULT') {
          setIsSendingText(false);
          if (cmd.ok) {
            setStatusFeedback({ text: `✓ ${cmd.command || cmd.keys}` });
          } else {
            setStatusFeedback({ text: cmd.error || `Failed: ${cmd.keys}`, isError: true });
          }
        } else if (cmd.type === 'SHORTCUT_ERROR') {
          setStatusFeedback({ text: cmd.error || 'Could not save shortcut', isError: true });
        }
      } catch (err: any) {
        console.error('Error handling message from PC:', err);
      }
    };

    socket.onerror = () => {
      // onclose handles state transition cleanly
    };

    socket.onclose = () => {
      if (isAltTabHoldingRef.current) {
        if (altTabTimerRef.current) {
          clearInterval(altTabTimerRef.current);
          altTabTimerRef.current = null;
        }
        isAltTabHoldingRef.current = false;
        setIsAltTabHolding(false);
        setAltTabStepCount(0);
      }
      setIsSendingText(false);
      setIsConnecting(false);
      setIsConnected(false);
      if (wsRef.current === socket) {
        wsRef.current = null;
        setWs(null);
      }
      setStatusFeedback({ text: 'Connection lost. Tap status pill to reconnect.', isError: true });
    };

    socket.send(JSON.stringify({ type: 'GET_SHORTCUTS' }));
  };

  const connectToPc = async (
    ipOrUrl: string,
    port: number,
    secret: string,
    isAutoReconnect = false,
    extra?: { pcId?: string; endpoints?: string[] }
  ) => {
    const attemptId = ++connectAttemptIdRef.current;
    setError('');
    setIsConnecting(true);
    setConnectingStatus('Connecting to PC...');

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore stale socket close error
      }
      wsRef.current = null;
      setWs(null);
    }

    const cleanIp = ipOrUrl.trim();
    const cleanSecret = secret.trim();
    const candidates = buildCandidateEndpoints(cleanIp, port, extra?.endpoints);

    const tryCandidateGroup = async (urls: string[], timeoutMs: number) => {
      for (const url of urls) {
        if (attemptId !== connectAttemptIdRef.current) return null;
        try {
          return await attemptSocketAuth(url, cleanSecret, timeoutMs);
        } catch (err: any) {
          if (err?.authRejected) throw err;
        }
      }
      return null;
    };

    try {
      const lanCandidates = candidates.filter(
        (u) => u.startsWith('ws://') && !/\.local[:/]/i.test(u)
      );
      const mdnsCandidates = candidates.filter((u) => /\.local[:/]/i.test(u));
      const tunnelCandidates = candidates.filter((u) => u.startsWith('wss://'));

      let winner = await tryCandidateGroup(lanCandidates, 1600);
      if (!winner && attemptId === connectAttemptIdRef.current && mdnsCandidates.length > 0) {
        setConnectingStatus('Checking .local hostname...');
        winner = await tryCandidateGroup(mdnsCandidates, 2000);
      }

      if (!winner && attemptId === connectAttemptIdRef.current && tunnelCandidates.length > 0) {
        setConnectingStatus('Connecting via Tunnel / VPN...');
        winner = await tryCandidateGroup(tunnelCandidates, 5500);
      }

      // If saved LAN/tunnel endpoints failed, auto-scan the local Wi-Fi subnet for matching pcId
      if (!winner && attemptId === connectAttemptIdRef.current && Platform.OS !== 'web') {
        setConnectingStatus('IP may have changed — scanning Wi-Fi...');
        const discovered = await discoverLocalPcs(extra?.pcId);
        const prioritized = extra?.pcId
          ? [
              ...discovered.filter((d) => d.pcId === extra.pcId),
              ...discovered.filter((d) => d.pcId !== extra.pcId),
            ]
          : discovered;

        for (const pc of prioritized) {
          if (attemptId !== connectAttemptIdRef.current) break;
          const discoveredUrls = buildCandidateEndpoints(pc.ip, pc.port, pc.endpoints);
          winner = await tryCandidateGroup(discoveredUrls, 2000);
          if (winner) break;
        }
      }

      if (attemptId !== connectAttemptIdRef.current) {
        winner?.socket.close();
        return;
      }

      if (winner) {
        const mergedEndpoints = buildCandidateEndpoints(
          winner.url,
          port,
          [...(winner.endpoints || []), ...(extra?.endpoints || []), ...candidates]
        );
        const connectedHostIp = winner.url.startsWith('ws://')
          ? extractHostFromUrl(winner.url)
          : cleanIp;

        const pairing: SavedPairing = {
          pcId: winner.pcId || extra?.pcId,
          ip: connectedHostIp,
          port,
          secret: cleanSecret,
          pcName: winner.pcName || savedPairingRef.current?.pcName,
          endpoints: mergedEndpoints,
        };
        savedPairingRef.current = pairing;
        setManualIp(pairing.ip);
        AsyncStorage.setItem(SAVED_PC_STORAGE_KEY, JSON.stringify(pairing)).catch(() => {});
        attachLiveSocketHandlers(winner.socket, winner.url, pairing);
        return;
      }

      setIsConnecting(false);
      setIsConnected(false);
      setError(
        'Could not reach your PC. Check that FreeDeck PC is running, or enable Cloudflare Tunnel if a VPN/WARP is active.'
      );
      setScanned(false);
      if (isAutoReconnect) setScreen('login');
    } catch (err: any) {
      if (attemptId !== connectAttemptIdRef.current) return;
      setIsConnecting(false);
      setIsConnected(false);
      if (err?.authRejected) {
        setError('Pairing secret expired or rejected. Please scan the PC QR code again.');
        if (isAutoReconnect) {
          AsyncStorage.removeItem(SAVED_PC_STORAGE_KEY).catch(() => {});
          savedPairingRef.current = null;
          setScreen('scanner');
        }
      } else {
        setError(err?.message || 'Connection failed.');
        if (isAutoReconnect) setScreen('login');
      }
      setScanned(false);
    }
  };

  // Load saved Alt+Tab interval and auto-reconnect on app boot
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(ALTTAB_INTERVAL_STORAGE_KEY)
      .then((val) => {
        const parsed = Number(val);
        if (mounted && (parsed === 200 || parsed === 300 || parsed === 500)) {
          setAltTabIntervalMs(parsed);
        }
      })
      .catch(() => {});

    AsyncStorage.getItem(SAVED_PC_STORAGE_KEY)
      .then((raw) => {
        if (!mounted) return;
        if (raw) {
          try {
            const saved: SavedPairing = JSON.parse(raw);
            if (saved?.ip && saved?.port && saved?.secret) {
              savedPairingRef.current = saved;
              setManualIp(saved.ip);
              setManualPort(String(saved.port));
              setManualSecret(saved.secret);
              void connectToPc(saved.ip, saved.port, saved.secret, true, {
                pcId: saved.pcId,
                endpoints: saved.endpoints,
              });
              return;
            }
          } catch {
            // ignore corrupted cache
          }
        }
        setScreen('login');
      })
      .catch(() => {
        if (mounted) setScreen('login');
      });

    return () => {
      mounted = false;
      connectAttemptIdRef.current++;
      if (altTabTimerRef.current) clearInterval(altTabTimerRef.current);
      wsRef.current?.close();
    };
  }, []);

  // Handle Android system back gesture / hardware back button cleanly
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (addModalVisible) {
        setAddModalVisible(false);
        return true;
      }
      if (screen === 'controller') {
        if (editMode) {
          setEditMode(false);
          return true;
        }
        if (activeFolder !== null) {
          setActiveFolder(null);
          return true;
        }
        return false;
      }
      if (screen === 'scanner') {
        setError('');
        setScanned(false);
        setScreen(isConnected ? 'controller' : 'login');
        return true;
      }
      return false;
    });

    return () => sub.remove();
  }, [addModalVisible, screen, editMode, activeFolder, isConnected]);

  // Reconnect automatically when returning to foreground while in controller, and release held Alt+Tab on background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        stopAltTabHold();
      }
      if (nextState === 'active' && screen === 'controller') {
        const socket = wsRef.current;
        const saved = savedPairingRef.current;
        if ((!socket || socket.readyState !== WebSocket.OPEN) && saved && !isConnecting) {
          void connectToPc(saved.ip, saved.port, saved.secret, false, {
            pcId: saved.pcId,
            endpoints: saved.endpoints,
          });
        }
      }
    });
    return () => sub.remove();
  }, [screen, isConnecting]);

  // Speech recognition event listeners
  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results?.[0]?.transcript || '';
    if (transcript) {
      setVoiceDraft(joinTranscript(speechPrefixRef.current, transcript));
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    setIsListening(false);
    if (event.error !== 'aborted' && event.error !== 'no-speech') {
      setStatusFeedback({
        text: event.message || `Speech error: ${event.error}`,
        isError: true,
      });
    }
  });

  useSpeechRecognitionEvent('end', () => {
    setIsListening(false);
  });

  const processPairingData = (dataString: string) => {
    try {
      const trimmed = dataString.trim();
      const parsed = JSON.parse(trimmed);
      const { pcId, ip, port, secret, endpoints } = parsed;
      if ((!ip && (!Array.isArray(endpoints) || endpoints.length === 0)) || !secret) {
        throw new Error('QR payload is missing required network parameters.');
      }
      void connectToPc(
        ip || endpoints[0],
        Number(port) || 8080,
        secret,
        false,
        { pcId, endpoints: Array.isArray(endpoints) ? endpoints : undefined }
      );
    } catch {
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
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      if (id) {
        setLastExecutedId(id);
        setTimeout(() => {
          setLastExecutedId((prev) => (prev === id ? null : prev));
        }, 320);
      }
      socket.send(JSON.stringify({ type: 'KEY_PRESS', id, keys, command }));
    } else {
      setStatusFeedback({ text: 'Disconnected — tap status pill to reconnect', isError: true });
    }
  };

  const handleDeleteShortcut = (shortcut: Shortcut) => {
    const performDelete = () => {
      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'DELETE_SHORTCUT', id: shortcut.id }));
        setStatusFeedback({ text: `Removed "${shortcut.command}"` });
      }
    };

    if (Platform.OS === 'web') {
      performDelete();
      return;
    }

    Alert.alert(
      'Delete Shortcut',
      `Remove "${shortcut.command}" (${shortcut.keys})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: performDelete },
      ]
    );
  };

  const openAddModal = (preselectedFolder?: string | null) => {
    setModalError('');
    if (preselectedFolder) {
      setNewFolderName(preselectedFolder);
      setIsCreatingNewFolder(false);
    } else {
      setNewFolderName(folders[0]?.name || 'System');
      setIsCreatingNewFolder(folders.length === 0);
    }
    setCustomFolderInput('');
    setNewLabel('');
    setSelectedModifiers([]);
    setMainKeyInput('');
    setAddModalVisible(true);
  };

  const toggleModifier = (mod: string) => {
    setSelectedModifiers((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
    );
  };

  const builtKeysString = () => {
    const trimmedKey = mainKeyInput.trim();
    if (trimmedKey.includes('+')) {
      return trimmedKey;
    }
    const parts = [...selectedModifiers];
    if (trimmedKey) parts.push(trimmedKey);
    return parts.join(' + ');
  };

  const handleSaveNewShortcut = () => {
    const targetFolder = (isCreatingNewFolder ? customFolderInput : newFolderName).trim();
    const label = newLabel.trim();
    const keys = builtKeysString().trim();

    if (!targetFolder) {
      setModalError('Please select or enter a folder name.');
      return;
    }
    if (!label) {
      setModalError('Please enter a button label.');
      return;
    }
    if (!keys) {
      setModalError('Please pick a preset or enter a key / shortcut combo.');
      return;
    }

    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setModalError('Not connected to PC right now.');
      return;
    }

    socket.send(
      JSON.stringify({
        type: 'ADD_SHORTCUT',
        folder: targetFolder,
        keys,
        command: label,
      })
    );
    setAddModalVisible(false);
    setActiveFolder(targetFolder);
    setStatusFeedback({ text: `✓ Added "${label}" to ${targetFolder}` });
  };

  const handleForgetAndSwitchPc = async () => {
    wsRef.current?.close();
    savedPairingRef.current = null;
    await AsyncStorage.removeItem(SAVED_PC_STORAGE_KEY).catch(() => {});
    setError('');
    setScanned(false);
    setScreen('scanner');
  };

  const startAltTabHold = () => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setStatusFeedback({ text: 'Disconnected — tap status pill to reconnect', isError: true });
      return;
    }
    if (altTabTimerRef.current) {
      clearInterval(altTabTimerRef.current);
      altTabTimerRef.current = null;
    }
    isAltTabHoldingRef.current = true;
    setIsAltTabHolding(true);
    setAltTabStepCount(1);
    socket.send(JSON.stringify({ type: 'ALT_TAB_START' }));

    altTabTimerRef.current = setInterval(() => {
      const activeSock = wsRef.current;
      if (!isAltTabHoldingRef.current || !activeSock || activeSock.readyState !== WebSocket.OPEN) {
        stopAltTabHold();
        return;
      }
      activeSock.send(JSON.stringify({ type: 'ALT_TAB_NEXT' }));
      setAltTabStepCount((prev) => prev + 1);
    }, altTabIntervalMs);
  };

  const stopAltTabHold = () => {
    if (altTabTimerRef.current) {
      clearInterval(altTabTimerRef.current);
      altTabTimerRef.current = null;
    }
    if (!isAltTabHoldingRef.current) return;
    isAltTabHoldingRef.current = false;
    setIsAltTabHolding(false);
    setAltTabStepCount(0);
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'ALT_TAB_END' }));
    }
  };

  const handleSelectAltTabSpeed = (ms: number) => {
    setAltTabIntervalMs(ms);
    AsyncStorage.setItem(ALTTAB_INTERVAL_STORAGE_KEY, String(ms)).catch(() => {});
  };

  const startVoiceRecording = async () => {
    micPressActiveRef.current = true;
    if (Platform.OS === 'web') {
      setStatusFeedback({
        text: 'Voice recording uses Android Speech Recognition; type in the box to send text on Web.',
        isError: true,
      });
      return;
    }
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setStatusFeedback({ text: 'Microphone or speech permission denied.', isError: true });
        return;
      }
      if (!micPressActiveRef.current) {
        return;
      }
      speechPrefixRef.current = voiceDraft.trim();
      setIsListening(true);
      ExpoSpeechRecognitionModule.start({
        lang: deviceLocale,
        interimResults: true,
        continuous: Platform.OS !== 'android' || Number(Platform.Version) >= 33,
        addsPunctuation: true,
      });
    } catch (err: any) {
      setIsListening(false);
      setStatusFeedback({
        text: err?.message || 'Speech recognition unavailable on this device.',
        isError: true,
      });
    }
  };

  const stopVoiceRecording = () => {
    micPressActiveRef.current = false;
    if (isListening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        setIsListening(false);
      }
    }
  };

  const handleClearVoiceDraft = () => {
    speechPrefixRef.current = '';
    setVoiceDraft('');
    if (isListening) {
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // ignore
      }
      setIsListening(false);
    }
  };

  const handleSendVoiceDraft = () => {
    const text = voiceDraft.trim();
    if (!text) return;
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setStatusFeedback({ text: 'Disconnected — tap status pill to reconnect', isError: true });
      return;
    }
    setIsSendingText(true);
    socket.send(
      JSON.stringify({
        type: 'TYPE_TEXT',
        id: `voice-${Date.now()}`,
        text,
      })
    );
    speechPrefixRef.current = '';
    setVoiceDraft('');
  };

  const handleManualReconnect = () => {
    const saved = savedPairingRef.current;
    if (saved && !isConnecting) {
      void connectToPc(saved.ip, saved.port, saved.secret, false, {
        pcId: saved.pcId,
        endpoints: saved.endpoints,
      });
    }
  };

  const renderBoot = () => (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <View style={[styles.content, { alignItems: 'center' }]}>
        <Image source={require('./assets/icon.png')} style={styles.brandLogo} />
        <Text style={[styles.title, { textAlign: 'center', marginTop: 18 }]}>FreeDeck</Text>
        <ActivityIndicator size="large" color="#38BDF8" style={{ marginTop: 24 }} />
        <Text style={styles.loadingText}>{connectingStatus || 'Reconnecting to your PC...'}</Text>
        <TouchableOpacity
          style={[styles.secondaryButton, { marginTop: 24 }]}
          onPress={() => {
            wsRef.current?.close();
            setIsConnecting(false);
            setScreen('scanner');
          }}
        >
          <Text style={styles.secondaryButtonText}>Pair Different PC</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );

  const renderLogin = () => (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <View style={styles.content}>
        <Image source={require('./assets/icon.png')} style={styles.brandLogo} />
        <Text style={[styles.title, { marginTop: 20 }]}>FreeDeck</Text>
        <Text style={styles.subtitle}>
          One-tap PC shortcuts and custom folders right from your phone.
        </Text>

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

          {savedPairingRef.current ? (
            <TouchableOpacity
              style={[styles.secondaryButton, { marginTop: 12 }]}
              onPress={handleManualReconnect}
            >
              <Text style={[styles.secondaryButtonText, { color: '#38BDF8' }]}>
                Reconnect to {savedPairingRef.current.pcName || savedPairingRef.current.ip}
              </Text>
            </TouchableOpacity>
          ) : null}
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
          <ScrollView contentContainerStyle={styles.manualContainer} keyboardShouldPersistTaps="handled">
            <Text style={styles.manualInstruction}>
              Enter the IP or Cloudflare Tunnel URL, or scan your Wi-Fi automatically:
            </Text>

            {!isWeb ? (
              <View style={{ marginBottom: 12 }}>
                <TouchableOpacity
                  style={styles.wifiScanButton}
                  disabled={isScanningWifi}
                  onPress={handleScanWifiForPcs}
                >
                  {isScanningWifi ? (
                    <ActivityIndicator size="small" color="#38BDF8" />
                  ) : (
                    <Text style={styles.wifiScanButtonText}>🔍 Find PC on Wi-Fi</Text>
                  )}
                </TouchableOpacity>
                {discoveredPcs.length > 0 ? (
                  <View style={styles.discoveredList}>
                    {discoveredPcs.map((pc) => (
                      <TouchableOpacity
                        key={`${pc.ip}-${pc.pcId || ''}`}
                        style={styles.discoveredChip}
                        onPress={() => {
                          setManualIp(pc.ip);
                          setManualPort(String(pc.port || 8080));
                        }}
                      >
                        <Text style={styles.discoveredChipTitle}>
                          {pc.pcName || 'FreeDeck PC'}
                        </Text>
                        <Text style={styles.discoveredChipIp}>{pc.ip}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            <Text style={styles.inputLabel}>PC IP or Tunnel URL</Text>
            <TextInput
              style={styles.textInputSingle}
              placeholder="e.g. 192.168.1.10 or wss://...trycloudflare.com"
              placeholderTextColor="#5A80A6"
              value={manualIp}
              onChangeText={setManualIp}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="default"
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
                  setError('Please enter both the IP / Tunnel URL and Secret token.');
                  return;
                }
                void connectToPc(manualIp, parseInt(manualPort, 10) || 8080, manualSecret, false);
              }}
            >
              {isConnecting ? (
                <ActivityIndicator color="#07182B" />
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
                  Paste the JSON payload copied from the PC FreeDeck app:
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
                  <Text style={styles.primaryButtonText}>Connect</Text>
                </TouchableOpacity>
              </View>
            ) : !permission ? (
              <View style={styles.centered}>
                <ActivityIndicator size="large" color="#38BDF8" />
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
          <Text style={styles.secondaryButtonText}>Back</Text>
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
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <StatusBar barStyle="light-content" />
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1, marginRight: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Image source={require('./assets/icon.png')} style={styles.headerLogo} />
              <View style={{ flex: 1 }}>
                <Text style={styles.headerTitle}>FreeDeck</Text>
                <TouchableOpacity
                  onPress={isConnected ? undefined : handleManualReconnect}
                  style={styles.statusPillRow}
                >
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: isConnected ? '#4ADE80' : isConnecting ? '#FBBF24' : '#FF4E45' },
                    ]}
                  />
                  <Text style={styles.headerSubtitle} numberOfLines={1}>
                    {isConnected
                      ? connectedHost
                      : isConnecting
                      ? connectingStatus
                      : 'Offline (Tap to retry)'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.addHeaderButton}
                onPress={() => openAddModal(activeFolder)}
              >
                <Text style={styles.addHeaderButtonText}>+ New</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.disconnectBadge}
                onPress={handleForgetAndSwitchPc}
              >
                <Text style={styles.disconnectBadgeText}>Switch PC</Text>
              </TouchableOpacity>
            </View>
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
            <View style={styles.subHeaderLeft}>
              <TouchableOpacity
                onPress={() => {
                  setEditMode(false);
                  setActiveFolder(null);
                }}
                style={styles.backFolderButton}
              >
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

            <TouchableOpacity
              onPress={() => setEditMode((v) => !v)}
              style={[styles.editToggleButton, editMode && styles.editToggleButtonActive]}
            >
              <Text style={[styles.editToggleText, editMode && { color: '#07182B' }]}>
                {editMode ? 'Done' : 'Edit'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.quickActionWrap}>
            <Pressable
              onPressIn={startAltTabHold}
              onPressOut={stopAltTabHold}
              style={[
                styles.quickAltTabButton,
                isAltTabHolding && styles.quickAltTabButtonActive,
              ]}
            >
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.quickAltTabTitle}>
                  {isAltTabHolding
                    ? `⟳ Holding Alt — Window #${altTabStepCount}`
                    : '⚡ Quick Switch Window'}
                </Text>
                <Text style={styles.quickAltTabHint}>
                  {isAltTabHolding
                    ? 'Release finger to select highlighted window'
                    : `Tap to flip • Hold to cycle every ${altTabIntervalMs}ms`}
                </Text>
              </View>
              <Text
                style={[
                  styles.quickAltTabBadge,
                  isAltTabHolding && { backgroundColor: '#4ADE80' },
                ]}
              >
                {isAltTabHolding ? 'HOLDING' : 'Alt + Tab'}
              </Text>
            </Pressable>

            <View style={styles.altTabSpeedRow}>
              <Text style={styles.altTabSpeedLabel}>Hold speed:</Text>
              {ALTTAB_SPEED_OPTIONS.map((ms) => {
                const active = altTabIntervalMs === ms;
                return (
                  <TouchableOpacity
                    key={ms}
                    onPress={() => handleSelectAltTabSpeed(ms)}
                    style={[styles.altTabSpeedChip, active && styles.altTabSpeedChipActive]}
                  >
                    <Text
                      style={[
                        styles.altTabSpeedChipText,
                        active && styles.altTabSpeedChipTextActive,
                      ]}
                    >
                      {ms}ms
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        <ScrollView contentContainerStyle={styles.grid} keyboardShouldPersistTaps="handled">
          {!activeFolder ? (
            <>
              {folders.map((f, idx) => {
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
              })}

              {/* Add New Folder Box */}
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.addFolderTile}
                onPress={() => {
                  openAddModal(null);
                  setIsCreatingNewFolder(true);
                }}
              >
                <Text style={styles.addFolderPlus}>＋</Text>
                <Text style={styles.addFolderLabel}>New Folder</Text>
                <Text style={styles.addFolderSub}>Create custom group</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              {visibleShortcuts.map((s, idx) => {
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
                    onPress={() => {
                      if (editMode) {
                        handleDeleteShortcut(s);
                      } else {
                        triggerShortcut(s.keys, s.command, s.id);
                      }
                    }}
                    onLongPress={() => handleDeleteShortcut(s)}
                  >
                    {editMode ? (
                      <View style={styles.deleteCornerBadge}>
                        <Text style={styles.deleteCornerText}>✕</Text>
                      </View>
                    ) : null}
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
              })}

              {/* Add Button inside Folder */}
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.addFolderTile}
                onPress={() => openAddModal(activeFolder)}
              >
                <Text style={styles.addFolderPlus}>＋</Text>
                <Text style={styles.addFolderLabel}>Add Button</Text>
                <Text style={styles.addFolderSub}>To {activeFolder}</Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>

        {/* Add Folder / Shortcut Modal */}
        <Modal
          visible={addModalVisible}
          animationType="slide"
          transparent
          onRequestClose={() => setAddModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View
              style={[
                styles.modalCard,
                { paddingBottom: Math.max(insets.bottom + 14, 24) },
              ]}
            >
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>New Deck Button</Text>
                <TouchableOpacity onPress={() => setAddModalVisible(false)}>
                  <Text style={styles.modalClose}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false}>
                <Text style={styles.inputLabel}>Folder</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginBottom: 10 }}
                >
                  {folders.map((f) => {
                    const selected = !isCreatingNewFolder && newFolderName === f.name;
                    const theme = getFolderTheme(f.name);
                    return (
                      <TouchableOpacity
                        key={f.name}
                        onPress={() => {
                          setIsCreatingNewFolder(false);
                          setNewFolderName(f.name);
                        }}
                        style={[
                          styles.modalFolderChip,
                          selected && {
                            backgroundColor: theme.bg,
                            borderColor: theme.accent,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.modalFolderChipText,
                            selected && { color: '#FFFFFF' },
                          ]}
                        >
                          {theme.icon} {f.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity
                    onPress={() => setIsCreatingNewFolder(true)}
                    style={[
                      styles.modalFolderChip,
                      isCreatingNewFolder && {
                        backgroundColor: '#0A2540',
                        borderColor: '#38BDF8',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modalFolderChipText,
                        isCreatingNewFolder && { color: '#38BDF8' },
                      ]}
                    >
                      + New Folder
                    </Text>
                  </TouchableOpacity>
                </ScrollView>

                {isCreatingNewFolder ? (
                  <TextInput
                    style={styles.textInputSingle}
                    placeholder="Enter new folder name (e.g. Gaming, VS Code)"
                    placeholderTextColor="#5A80A6"
                    value={customFolderInput}
                    onChangeText={setCustomFolderInput}
                  />
                ) : null}

                <Text style={styles.inputLabel}>Button Label</Text>
                <TextInput
                  style={styles.textInputSingle}
                  placeholder="e.g. Switch Window, Mute Mic, New Tab"
                  placeholderTextColor="#5A80A6"
                  value={newLabel}
                  onChangeText={setNewLabel}
                />

                <Text style={styles.inputLabel}>Quick Presets (Tap to fill)</Text>
                <View style={styles.presetWrap}>
                  {QUICK_KEY_PRESETS.map((p) => (
                    <TouchableOpacity
                      key={p.keys}
                      style={styles.presetChip}
                      onPress={() => {
                        setSelectedModifiers([]);
                        setMainKeyInput(p.keys);
                        if (!newLabel.trim()) setNewLabel(p.title);
                      }}
                    >
                      <Text style={styles.presetChipText}>{p.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.inputLabel}>Or Build Custom Key Combo</Text>
                <View style={styles.modifierRow}>
                  {MODIFIERS.map((mod) => {
                    const active = selectedModifiers.includes(mod);
                    return (
                      <TouchableOpacity
                        key={mod}
                        onPress={() => toggleModifier(mod)}
                        style={[styles.modChip, active && styles.modChipActive]}
                      >
                        <Text style={[styles.modChipText, active && { color: '#07182B' }]}>
                          {mod}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TextInput
                  style={[styles.textInputSingle, { marginTop: 10 }]}
                  placeholder="Key (e.g. Tab, K, Space, F5, or full Alt + Tab)"
                  placeholderTextColor="#5A80A6"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={mainKeyInput}
                  onChangeText={setMainKeyInput}
                />

                {builtKeysString() ? (
                  <Text style={styles.previewComboText}>
                    Shortcut preview: <Text style={{ color: '#38BDF8' }}>{builtKeysString()}</Text>
                  </Text>
                ) : null}

                {modalError ? <Text style={styles.errorText}>{modalError}</Text> : null}

                <TouchableOpacity
                  style={[styles.primaryButton, { marginTop: 18, maxWidth: '100%' }]}
                  onPress={handleSaveNewShortcut}
                >
                  <Text style={styles.primaryButtonText}>Save & Sync to PC</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* Bottom-Docked Voice-to-Text Input Bar */}
        <View style={[styles.voiceDock, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {isListening ? (
            <Text style={styles.voiceListeningHint}>
              ● Listening ({deviceLocale}) — release mic when done
            </Text>
          ) : null}
          <View style={styles.voiceInputRow}>
            <TextInput
              style={styles.voiceTextInput}
              placeholder={isListening ? 'Listening...' : 'Hold mic to dictate or type text...'}
              placeholderTextColor={isListening ? '#38BDF8' : '#5A80A6'}
              value={voiceDraft}
              onChangeText={setVoiceDraft}
              multiline
              maxLength={2000}
            />
            {voiceDraft.length > 0 ? (
              <TouchableOpacity
                style={styles.voiceClearBtn}
                onPress={handleClearVoiceDraft}
                accessibilityLabel="Clear drafted text"
              >
                <Text style={styles.voiceClearText}>✕</Text>
              </TouchableOpacity>
            ) : null}
            <Pressable
              onPressIn={() => {
                void startVoiceRecording();
              }}
              onPressOut={stopVoiceRecording}
              style={({ pressed }) => [
                styles.voiceMicBtn,
                (isListening || pressed) && styles.voiceMicBtnActive,
              ]}
              accessibilityLabel="Hold to speak"
            >
              <Text style={styles.voiceMicIcon}>{isListening ? '●' : '🎤'}</Text>
            </Pressable>
            <TouchableOpacity
              style={[
                styles.voiceSendBtn,
                (!voiceDraft.trim() || !isConnected || isSendingText) &&
                  styles.voiceSendBtnDisabled,
              ]}
              disabled={!voiceDraft.trim() || !isConnected || isSendingText}
              onPress={handleSendVoiceDraft}
            >
              <Text
                style={[
                  styles.voiceSendText,
                  (!voiceDraft.trim() || !isConnected || isSendingText) && { color: '#7FA2C7' },
                ]}
              >
                {isSendingText ? '...' : 'Send'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  };

  if (screen === 'boot') return renderBoot();
  if (screen === 'scanner') return renderScanner();
  if (screen === 'controller') return renderController();
  return renderLogin();
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <MainApp />
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#07182B',
    ...(Platform.OS === 'web'
      ? {
          maxWidth: 440,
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
  brandLogo: {
    width: 68,
    height: 68,
    borderRadius: 16,
  },
  headerLogo: {
    width: 38,
    height: 38,
    borderRadius: 10,
  },
  title: {
    fontSize: 40,
    fontWeight: '900',
    color: '#E2EEFA',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: '#88A9CD',
    marginBottom: 40,
    lineHeight: 23,
  },
  form: {
    width: '100%',
    alignItems: 'center',
  },
  primaryButton: {
    backgroundColor: '#38BDF8',
    paddingVertical: 15,
    paddingHorizontal: 28,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 340,
    elevation: 4,
  },
  primaryButtonText: {
    color: '#07182B',
    fontSize: 16,
    fontWeight: '800',
  },
  secondaryButton: {
    padding: 14,
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 14,
  },
  secondaryButtonText: {
    color: '#88A9CD',
    fontSize: 15,
    fontWeight: '700',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#E2EEFA',
  },
  statusPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#88A9CD',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addHeaderButton: {
    backgroundColor: '#38BDF8',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  addHeaderButtonText: {
    color: '#07182B',
    fontSize: 12,
    fontWeight: '900',
  },
  disconnectBadge: {
    backgroundColor: '#09203A',
    borderWidth: 1,
    borderColor: '#1E4E79',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  disconnectBadgeText: {
    color: '#94B3D6',
    fontSize: 12,
    fontWeight: '700',
  },
  tabSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#051324',
    borderRadius: 10,
    padding: 4,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#14365C',
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 7,
  },
  tabButtonActive: {
    backgroundColor: '#14365C',
  },
  tabButtonText: {
    color: '#88A9CD',
    fontSize: 13,
    fontWeight: '700',
  },
  tabButtonTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  manualContainer: {
    padding: 24,
  },
  manualInstruction: {
    color: '#88A9CD',
    fontSize: 14,
    marginBottom: 16,
    lineHeight: 20,
  },
  inputLabel: {
    color: '#B4CBE5',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 12,
  },
  textInputSingle: {
    backgroundColor: '#051324',
    borderWidth: 1,
    borderColor: '#1E4E79',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#FFFFFF',
    fontSize: 15,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    marginBottom: 8,
  },
  subHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  backFolderButton: {
    marginRight: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#09203A',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#14365C',
  },
  backFolderText: {
    color: '#E2EEFA',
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
    fontSize: 14,
    fontWeight: '800',
  },
  editToggleButton: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1E4E79',
    backgroundColor: '#09203A',
  },
  editToggleButtonActive: {
    backgroundColor: '#38BDF8',
    borderColor: '#38BDF8',
  },
  editToggleText: {
    color: '#B4CBE5',
    fontSize: 12,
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
    color: '#07182B',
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
    borderColor: '#38BDF8',
    borderRadius: 16,
    backgroundColor: 'transparent',
  },
  scannerOverlayText: {
    color: '#E2EEFA',
    marginTop: 18,
    fontSize: 14,
    fontWeight: '700',
    backgroundColor: 'rgba(7, 24, 43, 0.8)',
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
    backgroundColor: '#051324',
  },
  webFallbackTitle: {
    color: '#E2EEFA',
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
    backgroundColor: '#07182B',
    color: '#E2EEFA',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#14406B',
    fontFamily: Platform.select({ web: 'monospace', default: undefined }),
    fontSize: 12,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#B4CBE5',
    marginTop: 12,
    fontSize: 14,
  },
  permissionBox: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  permissionTitle: {
    color: '#E2EEFA',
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
    color: '#FCA5A5',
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
  addFolderTile: {
    width: '48%',
    minHeight: 128,
    padding: 16,
    borderRadius: 16,
    marginBottom: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#1E4E79',
    backgroundColor: '#09203A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  addFolderPlus: {
    fontSize: 28,
    color: '#38BDF8',
    fontWeight: '700',
    marginBottom: 4,
  },
  addFolderLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#E2EEFA',
  },
  addFolderSub: {
    fontSize: 11,
    color: '#7FA2C7',
    marginTop: 2,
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
    position: 'relative',
  },
  deleteCornerBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteCornerText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
  },
  shortcutLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 22,
    paddingRight: 18,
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 10, 20, 0.78)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#09203A',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    maxHeight: '88%',
    borderTopWidth: 2,
    borderColor: '#1E4E79',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  modalClose: {
    fontSize: 20,
    color: '#94A3B8',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  modalFolderChip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#14365C',
    backgroundColor: '#051324',
    marginRight: 8,
  },
  modalFolderChipText: {
    color: '#94B3D6',
    fontSize: 13,
    fontWeight: '700',
  },
  presetWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    backgroundColor: '#051324',
    borderWidth: 1,
    borderColor: '#1E4E79',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  presetChipText: {
    color: '#E2EEFA',
    fontSize: 12,
    fontWeight: '700',
  },
  modifierRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1E4E79',
    backgroundColor: '#051324',
    alignItems: 'center',
  },
  modChipActive: {
    backgroundColor: '#38BDF8',
    borderColor: '#38BDF8',
  },
  modChipText: {
    color: '#B4CBE5',
    fontSize: 13,
    fontWeight: '800',
  },
  previewComboText: {
    marginTop: 10,
    fontSize: 13,
    color: '#94B3D6',
    fontWeight: '700',
  },
  wifiScanButton: {
    backgroundColor: '#0A2540',
    borderWidth: 1,
    borderColor: '#38BDF8',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  wifiScanButtonText: {
    color: '#E0F2FE',
    fontSize: 13,
    fontWeight: '800',
  },
  discoveredList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  discoveredChip: {
    backgroundColor: '#09203A',
    borderWidth: 1,
    borderColor: '#1DB954',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  discoveredChipTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  discoveredChipIp: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '700',
  },
  quickAltTabButtonActive: {
    backgroundColor: '#0E3A5F',
    borderColor: '#4ADE80',
  },
  quickAltTabHint: {
    color: '#7FA2C7',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  altTabSpeedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 6,
  },
  altTabSpeedLabel: {
    color: '#7FA2C7',
    fontSize: 11,
    fontWeight: '700',
    marginRight: 2,
  },
  altTabSpeedChip: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#14365C',
    backgroundColor: '#051324',
  },
  altTabSpeedChipActive: {
    backgroundColor: '#163D66',
    borderColor: '#38BDF8',
  },
  altTabSpeedChipText: {
    color: '#7FA2C7',
    fontSize: 11,
    fontWeight: '700',
  },
  altTabSpeedChipTextActive: {
    color: '#FFFFFF',
  },
  voiceDock: {
    backgroundColor: '#09203A',
    borderTopWidth: 1,
    borderColor: '#14365C',
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  voiceListeningHint: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 6,
  },
  voiceInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  voiceTextInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 96,
    backgroundColor: '#051324',
    borderWidth: 1,
    borderColor: '#1E4E79',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontSize: 14,
  },
  voiceClearBtn: {
    width: 38,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#3B1219',
    borderWidth: 1,
    borderColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceClearText: {
    color: '#FCA5A5',
    fontSize: 15,
    fontWeight: '900',
  },
  voiceMicBtn: {
    width: 44,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#0A2540',
    borderWidth: 1,
    borderColor: '#38BDF8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceMicBtnActive: {
    backgroundColor: '#7F1D1D',
    borderColor: '#FF4E45',
  },
  voiceMicIcon: {
    fontSize: 18,
    color: '#FFFFFF',
  },
  voiceSendBtn: {
    height: 42,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#38BDF8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceSendBtnDisabled: {
    backgroundColor: '#14365C',
  },
  voiceSendText: {
    color: '#07182B',
    fontSize: 13,
    fontWeight: '900',
  },
});

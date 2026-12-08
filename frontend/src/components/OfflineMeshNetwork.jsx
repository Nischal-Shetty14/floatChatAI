import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Radio, Wifi, WifiOff, Lock, Send, AlertTriangle, CheckCircle2,
  Clock, Share2, Play, Pause, SkipForward, RotateCcw, Power, Info, ShieldCheck
} from 'lucide-react';
import { MESH_LINKS, findMeshRoute, getLinkBetween } from '../utils/meshRouting';

const INITIAL_PEERS = [
  {
    id: 'NODE-LOCAL-01',
    shortLabel: 'YOUR PHONE',
    subLabel: 'Origin (BLE / UHF)',
    icon: '📱',
    name: 'Your Device (Local Node)',
    type: 'ORIGIN_NODE',
    x: 95,
    y: 180,
    distanceMeters: 0,
    rssiDbm: -32,
    batteryPercent: 84,
    protocol: 'BLE 5.3 & Wi-Fi Direct',
    bufferCount: 0,
    online: true,
    roleDescription: 'Encrypts your SOS with AES-GCM-256 and broadcasts to nearby devices.'
  },
  {
    id: 'PEER-PHONE-19',
    shortLabel: 'Peer #19 (75m)',
    subLabel: 'Citizen Phone',
    icon: '📲',
    name: 'Citizen Mobile (Peer #19)',
    type: 'CITIZEN_PHONE',
    x: 265,
    y: 105,
    distanceMeters: 75,
    rssiDbm: -68,
    batteryPercent: 62,
    protocol: 'BLE 5.3 (2.4 GHz)',
    bufferCount: 0,
    online: true,
    roleDescription: 'Nearby citizen phone acting as a silent, encrypted relay hop.'
  },
  {
    id: 'PEER-DRONE-02',
    shortLabel: 'Drone Sky-2',
    subLabel: 'Wi-Fi Direct (190m)',
    icon: '🛸',
    name: 'NDRF Mesh Drone Sky-2',
    type: 'DRONE_RELAY',
    x: 445,
    y: 105,
    distanceMeters: 190,
    rssiDbm: -74,
    batteryPercent: 88,
    protocol: 'Wi-Fi Direct 802.11ax (5.8 GHz)',
    bufferCount: 0,
    online: true,
    roleDescription: 'High-altitude airborne relay bridging ground phones to the Coast Guard.'
  },
  {
    id: 'PEER-BUOY-01',
    shortLabel: 'Buoy FC-PAC-01',
    subLabel: 'UHF Backup (380m)',
    icon: '⚓',
    name: 'FloatChat Ocean Buoy FC-PAC-01',
    type: 'OCEAN_BUOY',
    x: 360,
    y: 270,
    distanceMeters: 380,
    rssiDbm: -84,
    batteryPercent: 94,
    protocol: 'Long-Range UHF Radio',
    bufferCount: 0,
    online: true,
    roleDescription: 'Solar-powered ocean buoy that acts as an automatic backup relay.'
  },
  {
    id: 'GATEWAY-SAT-01',
    shortLabel: 'STARLINK GATEWAY',
    subLabel: 'Coast Guard Base',
    icon: '🛰️',
    name: 'Coast Guard Starlink Gateway',
    type: 'RESCUE_GATEWAY',
    x: 610,
    y: 180,
    distanceMeters: 1200,
    rssiDbm: -90,
    batteryPercent: 100,
    protocol: 'Starlink Satellite Uplink',
    bufferCount: 0,
    online: true,
    roleDescription: 'Online rescue headquarters. Decrypts alerts and sends back a signed receipt.'
  }
];

const HOW_IT_WORKS_STEPS = [
  {
    step: '1',
    title: 'Seal & ID',
    desc: 'Your phone encrypts the alert (AES-GCM-256) and stamps a unique Packet ID + TTL so it cannot loop forever.'
  },
  {
    step: '2',
    title: 'Multi-Hop Relay',
    desc: 'Without cell towers, nearby phones, drones, and ocean buoys pass the encrypted packet hop-by-hop.'
  },
  {
    step: '3',
    title: 'Auto-Reroute & Buffer',
    desc: 'If a relay goes down, the mesh picks another path. If no path exists, the node stores it until a link returns.'
  },
  {
    step: '4',
    title: 'Signed Receipt (ACK)',
    desc: 'Once the Starlink Gateway receives the alert, it sends a cryptographic ACK back down the chain.'
  }
];

export default function OfflineMeshNetwork({
  isOfflineMode,
  onToggleOfflineMode,
  userLocation
}) {
  const [meshPeers, setMeshPeers] = useState(INITIAL_PEERS);
  const [meshMessages, setMeshMessages] = useState([
    {
      id: 'PKT-9921',
      senderName: 'Priya Sharma & Family',
      senderNodeId: 'NODE-LOCAL-01',
      type: 'EMERGENCY_SOS',
      timestamp: new Date(Date.now() - 14 * 60000).toISOString(),
      status: 'ACKNOWLEDGED',
      hops: 3,
      ttl: 6,
      decryptedText: 'Water at 1.4m on Marina Colony 1st floor. 2 Adults, 2 Children trapped. Immediate boat rescue needed.',
      hopTrail: [
        'Your Device (Local Node)',
        'Citizen Mobile (Peer #19)',
        'NDRF Mesh Drone Sky-2',
        'Coast Guard Starlink Gateway'
      ],
      ackSignature: 'ACK-CG-7721'
    }
  ]);

  const [inputMsg, setInputMsg] = useState('');
  const [msgType, setMsgType] = useState('EMERGENCY_SOS');
  const [selectedNodeId, setSelectedNodeId] = useState('NODE-LOCAL-01');
  const [seenPacketIds, setSeenPacketIds] = useState(() => new Set(['PKT-9921']));
  const [speedMs, setSpeedMs] = useState(1400);
  const [isPaused, setIsPaused] = useState(false);

  // Simulation state machine
  const [simState, setSimState] = useState({
    phase: 'IDLE', // IDLE | HOPPING | DELIVERED | ACK_RETURNING | BUFFERED
    packetId: null,
    packetPreview: '',
    route: [],
    stepIndex: 0,
    isAck: false,
    bufferedAtNodeId: null,
    explanation: 'Mesh Ready. Pick a scenario below or send a message to watch how packets travel without cell towers.'
  });

  const [liveRelayLogs, setLiveRelayLogs] = useState([
    { time: new Date().toTimeString().split(' ')[0], text: 'Mesh scanner ready. 5 nodes initialized (4 relays + 1 gateway).' }
  ]);

  const broadcastChannelRef = useRef(null);
  const peersRef = useRef(meshPeers);
  peersRef.current = meshPeers;

  const selectedNode = useMemo(
    () => meshPeers.find((p) => p.id === selectedNodeId) || meshPeers[0],
    [meshPeers, selectedNodeId]
  );

  const currentRoutePreview = useMemo(
    () => findMeshRoute(meshPeers, MESH_LINKS, 'NODE-LOCAL-01', 'GATEWAY-SAT-01'),
    [meshPeers]
  );

  const addRelayLog = useCallback((text) => {
    const now = new Date();
    const timeStr = `${now.toTimeString().split(' ')[0]}.${String(now.getMilliseconds()).padStart(3, '0')}`;
    setLiveRelayLogs((prev) => [{ time: timeStr, text }, ...prev.slice(0, 18)]);
  }, []);

  const handleIncomingMeshPacket = useCallback((packet) => {
    setSeenPacketIds((prev) => {
      if (prev.has(packet.id)) {
        addRelayLog(`[DEDUP] Duplicate ${packet.id} ignored (prevents infinite loops).`);
        return prev;
      }
      const next = new Set(prev);
      next.add(packet.id);
      addRelayLog(`[SYNC] Received ${packet.id} from another browser tab via BroadcastChannel.`);
      setMeshMessages((msgs) => [packet, ...msgs]);
      return next;
    });
  }, [addRelayLog]);

  useEffect(() => {
    try {
      if ('BroadcastChannel' in window) {
        broadcastChannelRef.current = new BroadcastChannel('floatchat_mesh_p2p_channel');
        broadcastChannelRef.current.onmessage = (event) => {
          if (event.data?.id) handleIncomingMeshPacket(event.data);
        };
      }
    } catch {
      // BroadcastChannel unavailable
    }
    return () => {
      if (broadcastChannelRef.current) broadcastChannelRef.current.close();
    };
  }, [handleIncomingMeshPacket]);

  // Start a simulation for a packet ID
  const startSimulation = useCallback((packetId, previewText) => {
    const routeResult = findMeshRoute(peersRef.current, MESH_LINKS, 'NODE-LOCAL-01', 'GATEWAY-SAT-01');
    const peerMap = new Map(peersRef.current.map((p) => [p.id, p]));

    setIsPaused(false);
    addRelayLog(`[START] ${packetId} encrypted (AES-GCM-256). Scanning for path to Gateway...`);

    if (routeResult.reachable) {
      const names = routeResult.path.map((id) => peerMap.get(id)?.shortLabel || id).join(' → ');
      addRelayLog(`[ROUTE] Path found: ${names}`);
      setSimState({
        phase: 'HOPPING',
        packetId,
        packetPreview: previewText,
        route: routeResult.path,
        stepIndex: 0,
        isAck: false,
        bufferedAtNodeId: null,
        explanation: `Step 1 (Encrypt & Send): Your phone sealed ${packetId} and is transmitting it to ${peerMap.get(routeResult.path[1])?.name || 'next peer'}.`
      });
    } else {
      const partialPath = routeResult.path.length > 0 ? routeResult.path : ['NODE-LOCAL-01'];
      const furthestId = partialPath[partialPath.length - 1];
      addRelayLog(`[WARN] No complete path to Gateway. ${packetId} will buffer at ${peerMap.get(furthestId)?.shortLabel || furthestId}.`);
      setSimState({
        phase: partialPath.length > 1 ? 'HOPPING' : 'BUFFERED',
        packetId,
        packetPreview: previewText,
        route: partialPath,
        stepIndex: 0,
        isAck: false,
        bufferedAtNodeId: partialPath.length === 1 ? furthestId : null,
        explanation: partialPath.length > 1
          ? `Path to Gateway is broken! Forwarding ${packetId} as far as possible before buffering.`
          : `No relay nodes reachable! ${packetId} is stored safely in Your Phone's buffer until a relay comes online.`
      });
      if (partialPath.length === 1) {
        setMeshPeers((prev) => prev.map((p) => (p.id === furthestId ? { ...p, bufferCount: p.bufferCount + 1 } : p)));
      }
    }
  }, [addRelayLog]);

  // Advance simulation by one hop
  const advanceStep = useCallback(() => {
    setSimState((prev) => {
      if (prev.phase === 'IDLE' || prev.phase === 'BUFFERED') return prev;
      const peerMap = new Map(peersRef.current.map((p) => [p.id, p]));

      if (prev.phase === 'HOPPING') {
        const nextIdx = prev.stepIndex + 1;
        // Check if next node is still online; if it went offline mid-flight, re-route!
        if (nextIdx < prev.route.length) {
          const currentId = prev.route[prev.stepIndex];
          const nextId = prev.route[nextIdx];
          const nextPeer = peerMap.get(nextId);

          if (!nextPeer || !nextPeer.online) {
            const reroute = findMeshRoute(peersRef.current, MESH_LINKS, currentId, 'GATEWAY-SAT-01');
            if (reroute.reachable) {
              addRelayLog(`[REROUTE] ${nextId} went offline! Rerouting from ${peerMap.get(currentId)?.shortLabel}.`);
              return {
                ...prev,
                route: reroute.path,
                stepIndex: 1,
                explanation: `Link changed! ${peerMap.get(currentId)?.name} rerouted ${prev.packetId} through ${peerMap.get(reroute.path[1])?.name}.`
              };
            }
            addRelayLog(`[BUFFER] ${nextId} offline and no alternate route. ${prev.packetId} buffered at ${peerMap.get(currentId)?.shortLabel}.`);
            setMeshPeers((ps) => ps.map((p) => (p.id === currentId ? { ...p, bufferCount: p.bufferCount + 1 } : p)));
            return {
              ...prev,
              phase: 'BUFFERED',
              bufferedAtNodeId: currentId,
              explanation: `Store-and-Forward active: ${peerMap.get(currentId)?.name} is holding ${prev.packetId} in its local buffer until a path to the Gateway opens.`
            };
          }

          const link = getLinkBetween(MESH_LINKS, currentId, nextId);
          const reachedGateway = nextId === 'GATEWAY-SAT-01';

          if (reachedGateway) {
            addRelayLog(`[DELIVERED] ${prev.packetId} reached Coast Guard Starlink Gateway!`);
            setMeshMessages((msgs) =>
              msgs.map((m) =>
                m.id === prev.packetId
                  ? {
                      ...m,
                      status: 'DELIVERED',
                      hops: nextIdx,
                      hopTrail: prev.route.map((id) => peerMap.get(id)?.name || id)
                    }
                  : m
              )
            );
            return {
              ...prev,
              phase: 'DELIVERED',
              stepIndex: nextIdx,
              explanation: `Delivered! ${nextPeer.name} decrypted ${prev.packetId}. Preparing signed receipt (ACK) back to your phone...`
            };
          }

          addRelayLog(`[HOP ${nextIdx}] ${peerMap.get(currentId)?.shortLabel} → ${nextPeer.shortLabel} via ${link?.protocol || 'Mesh'}.`);
          return {
            ...prev,
            stepIndex: nextIdx,
            explanation: `Hop ${nextIdx}: ${nextPeer.name} received ${prev.packetId} via ${link?.protocol || 'Mesh'}, verified it isn't a duplicate, and is forwarding it.`
          };
        }

        // Reached end of a partial (non-gateway) path -> Buffer here
        const holdId = prev.route[prev.route.length - 1];
        addRelayLog(`[BUFFER] ${prev.packetId} stored at ${peerMap.get(holdId)?.shortLabel} waiting for Gateway link.`);
        setMeshPeers((ps) => ps.map((p) => (p.id === holdId ? { ...p, bufferCount: p.bufferCount + 1 } : p)));
        return {
          ...prev,
          phase: 'BUFFERED',
          bufferedAtNodeId: holdId,
          explanation: `Store-and-Forward: ${peerMap.get(holdId)?.name} cannot reach the Gateway right now. It will hold ${prev.packetId} until a relay or Gateway comes online.`
        };
      }

      if (prev.phase === 'DELIVERED') {
        const reverseRoute = [...prev.route].reverse();
        addRelayLog(`[ACK] Gateway signed receipt for ${prev.packetId}. Returning ACK along mesh...`);
        return {
          ...prev,
          phase: 'ACK_RETURNING',
          route: reverseRoute,
          stepIndex: 0,
          isAck: true,
          explanation: `Returning ACK: Coast Guard Gateway sent a signed delivery receipt back along the mesh chain.`
        };
      }

      if (prev.phase === 'ACK_RETURNING') {
        const nextIdx = prev.stepIndex + 1;
        if (nextIdx < prev.route.length) {
          const targetId = prev.route[nextIdx];
          if (targetId === 'NODE-LOCAL-01') {
            const ackCode = `ACK-CG-${Math.floor(1000 + Math.random() * 9000)}`;
            addRelayLog(`[CONFIRMED] ${prev.packetId} acknowledged with ${ackCode}.`);
            setMeshMessages((msgs) =>
              msgs.map((m) =>
                m.id === prev.packetId
                  ? { ...m, status: 'ACKNOWLEDGED', ackSignature: ackCode }
                  : m
              )
            );
            return {
              ...prev,
              phase: 'IDLE',
              stepIndex: nextIdx,
              isAck: false,
              explanation: `Complete! Your phone received signed receipt ${ackCode}. Rescue teams have your alert.`
            };
          }
          return {
            ...prev,
            stepIndex: nextIdx,
            explanation: `ACK hopping back through ${peerMap.get(targetId)?.name} toward your phone...`
          };
        }
        return { ...prev, phase: 'IDLE', isAck: false };
      }

      return prev;
    });
  }, [addRelayLog]);

  // Auto-advance timer when running & not paused
  useEffect(() => {
    if (isPaused || simState.phase === 'IDLE' || simState.phase === 'BUFFERED') return undefined;
    const timer = setTimeout(advanceStep, speedMs);
    return () => clearTimeout(timer);
  }, [isPaused, simState.phase, simState.stepIndex, speedMs, advanceStep]);

  // Auto-resume buffered packet if a path to the Gateway becomes available!
  useEffect(() => {
    if (simState.phase !== 'BUFFERED' || !simState.bufferedAtNodeId) return;
    const resumeRoute = findMeshRoute(meshPeers, MESH_LINKS, simState.bufferedAtNodeId, 'GATEWAY-SAT-01');
    if (resumeRoute.reachable) {
      const peerMap = new Map(meshPeers.map((p) => [p.id, p]));
      const holdId = simState.bufferedAtNodeId;
      addRelayLog(`[RESUME] Link restored! ${peerMap.get(holdId)?.shortLabel} forwarding buffered ${simState.packetId}.`);
      setMeshPeers((ps) => ps.map((p) => (p.id === holdId ? { ...p, bufferCount: Math.max(0, p.bufferCount - 1) } : p)));
      setSimState((prev) => ({
        ...prev,
        phase: 'HOPPING',
        route: resumeRoute.path,
        stepIndex: 0,
        bufferedAtNodeId: null,
        explanation: `Link restored! ${peerMap.get(holdId)?.name} is now forwarding buffered ${prev.packetId} to ${peerMap.get(resumeRoute.path[1])?.name}.`
      }));
    }
  }, [meshPeers, simState.phase, simState.bufferedAtNodeId, simState.packetId, addRelayLog]);

  const toggleNodeOnline = (nodeId) => {
    if (nodeId === 'NODE-LOCAL-01') return;
    setMeshPeers((prev) =>
      prev.map((p) => {
        if (p.id !== nodeId) return p;
        const nextOnline = !p.online;
        addRelayLog(`[NODE] ${p.shortLabel} switched ${nextOnline ? 'ONLINE' : 'OFFLINE'}.`);
        return { ...p, online: nextOnline };
      })
    );
  };

  const applyScenario = (scenario) => {
    setMeshPeers((prev) =>
      prev.map((p) => {
        if (scenario === 'normal') return { ...p, online: true, bufferCount: 0 };
        if (scenario === 'drone_down') return { ...p, online: p.id !== 'PEER-DRONE-02', bufferCount: 0 };
        if (scenario === 'broken_link') return { ...p, online: p.id !== 'GATEWAY-SAT-01', bufferCount: 0 };
        return p;
      })
    );
    const pktId = `PKT-${Math.floor(1000 + Math.random() * 9000)}`;
    const labels = {
      normal: 'Normal Relay Test',
      drone_down: 'Reroute via Buoy Test',
      broken_link: 'Store & Forward Test'
    };
    setTimeout(() => startSimulation(pktId, labels[scenario]), 50);
  };

  const handleBroadcastMessage = async (e) => {
    e.preventDefault();
    if (!inputMsg.trim()) return;

    const packetId = `PKT-${Math.floor(1000 + Math.random() * 9000)}`;
    const newPacket = {
      id: packetId,
      senderName: 'You (Local Device)',
      senderNodeId: 'NODE-LOCAL-01',
      type: msgType,
      timestamp: new Date().toISOString(),
      status: 'QUEUED',
      hops: 0,
      ttl: 6,
      decryptedText: inputMsg.trim(),
      coordinates: userLocation || { lat: 13.052, lng: 80.235 },
      hopTrail: ['Your Device (Local Node)'],
      ackSignature: null
    };

    setMeshMessages((prev) => [newPacket, ...prev]);
    setSeenPacketIds((prev) => new Set(prev).add(packetId));
    setInputMsg('');

    if (broadcastChannelRef.current) {
      try {
        broadcastChannelRef.current.postMessage(newPacket);
      } catch {
        // Ignore
      }
    }

    startSimulation(packetId, newPacket.decryptedText);

    try {
      await fetch('/api/disaster/mesh/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packet: newPacket })
      });
    } catch {
      // Expected when offline
    }
  };

  // Packet visual coordinates
  const activeNodeId = simState.route[simState.stepIndex] || 'NODE-LOCAL-01';
  const activePeerPos = meshPeers.find((p) => p.id === activeNodeId) || meshPeers[0];
  const isSimRunning = simState.phase !== 'IDLE';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '24px' }}>
      {/* 1. Header & Mode Banner */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderLeft: `4px solid ${isOfflineMode ? 'var(--color-warning)' : 'var(--color-primary)'}`,
        borderRadius: 'var(--radius-md)',
        padding: '16px 20px',
        boxShadow: 'var(--shadow-card)',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px'
      }}>
        <div style={{ maxWidth: '720px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{
              fontSize: '11px',
              fontWeight: '700',
              padding: '3px 10px',
              borderRadius: '999px',
              background: isOfflineMode ? 'var(--color-warning-bg)' : 'var(--color-info-bg)',
              color: isOfflineMode ? 'var(--color-warning)' : 'var(--color-primary)',
              border: `1px solid ${isOfflineMode ? 'var(--color-warning-border)' : 'var(--border-strong)'}`
            }}>
              {isOfflineMode ? 'OFFLINE P2P MESH ACTIVE' : 'HYBRID MESH + CELLULAR'}
            </span>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Bluetooth 5.3 • Wi-Fi Direct • Long-Range UHF
            </span>
          </div>
          <h2 className="page-title" style={{ marginTop: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isOfflineMode ? <WifiOff size={20} color="var(--color-warning)" /> : <Radio size={20} color="var(--color-primary)" />}
            Offline Peer-to-Peer Emergency Mesh
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            When cell towers fail, your phone hops encrypted SOS alerts across nearby phones, drones, and ocean buoys until reaching a Coast Guard gateway.
          </p>
        </div>

        <button
          onClick={onToggleOfflineMode}
          style={{
            padding: '9px 14px',
            borderRadius: 'var(--radius-sm)',
            border: `1px solid ${isOfflineMode ? 'var(--color-warning)' : 'var(--color-primary)'}`,
            background: isOfflineMode ? 'var(--color-warning)' : 'var(--color-primary-light)',
            color: isOfflineMode ? '#fff' : 'var(--color-primary)',
            fontWeight: '600',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          {isOfflineMode ? <WifiOff size={15} /> : <Wifi size={15} />}
          <span>{isOfflineMode ? 'Switch Back to Online' : 'Simulate Cell Tower Failure'}</span>
        </button>
      </div>

      {/* 2. How It Works (4-Step Plain English Strip) */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: '10px'
      }}>
        {HOW_IT_WORKS_STEPS.map((item) => (
          <div key={item.step} style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            padding: '10px 12px',
            display: 'flex',
            gap: '10px',
            alignItems: 'flex-start'
          }}>
            <span style={{
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              background: 'var(--color-primary-light)',
              color: 'var(--color-primary)',
              fontSize: '12px',
              fontWeight: '700',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}>
              {item.step}
            </span>
            <div>
              <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>{item.title}</div>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: '2px' }}>{item.desc}</div>
            </div>
          </div>
        ))}
      </div>

      {/* 3. Interactive Topology & Live Explainer */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
        {/* Left: Topology Canvas + Scenario Controls */}
        <div style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          padding: '16px',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Share2 size={16} color="var(--color-primary)" />
                Interactive Mesh Simulator
              </h3>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                Click any node to inspect or toggle it offline.
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => startSimulation(`PKT-${Math.floor(1000 + Math.random() * 9000)}`, 'Quick Test Ping')}
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: 'none',
                  background: 'var(--color-primary)',
                  color: '#fff',
                  fontSize: '12px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <Play size={13} /> Run Test
              </button>
              <button
                type="button"
                onClick={() => setIsPaused((p) => !p)}
                disabled={!isSimRunning || simState.phase === 'BUFFERED'}
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-app)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  fontWeight: '600',
                  cursor: !isSimRunning ? 'not-allowed' : 'pointer',
                  opacity: !isSimRunning ? 0.5 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                {isPaused ? <Play size={13} /> : <Pause size={13} />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={advanceStep}
                disabled={!isSimRunning || simState.phase === 'BUFFERED'}
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-app)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  fontWeight: '600',
                  cursor: !isSimRunning ? 'not-allowed' : 'pointer',
                  opacity: !isSimRunning ? 0.5 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <SkipForward size={13} /> Step
              </button>
            </div>
          </div>

          {/* 1-Click Scenario Presets */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', marginRight: '4px' }}>PRESETS:</span>
            <button
              type="button"
              onClick={() => applyScenario('normal')}
              style={{
                padding: '4px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: '600', cursor: 'pointer',
                border: '1px solid var(--border-strong)', background: 'var(--bg-app)', color: 'var(--text-primary)'
              }}
            >
              1. Normal Relay
            </button>
            <button
              type="button"
              onClick={() => applyScenario('drone_down')}
              style={{
                padding: '4px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: '600', cursor: 'pointer',
                border: '1px solid var(--color-warning-border)', background: 'var(--color-warning-bg)', color: 'var(--color-warning)'
              }}
            >
              2. Drone Offline (Auto-Reroute)
            </button>
            <button
              type="button"
              onClick={() => applyScenario('broken_link')}
              style={{
                padding: '4px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: '600', cursor: 'pointer',
                border: '1px solid var(--color-danger-border)', background: 'var(--color-danger-bg)', color: 'var(--color-danger)'
              }}
            >
              3. Gateway Down (Store & Forward)
            </button>
            <button
              type="button"
              onClick={() => setSpeedMs((s) => (s === 1400 ? 700 : 1400))}
              style={{
                marginLeft: 'auto', padding: '4px 8px', borderRadius: 'var(--radius-sm)', fontSize: '11px', fontWeight: '600',
                cursor: 'pointer', border: '1px solid var(--border)', background: 'var(--bg-app)', color: 'var(--text-secondary)'
              }}
            >
              Speed: {speedMs === 700 ? '2x Fast' : '1x Normal'}
            </button>
          </div>

          {/* SVG Topology Canvas */}
          <div style={{ background: '#0B192C', borderRadius: 'var(--radius-sm)', height: '330px', position: 'relative', overflow: 'hidden' }}>
            <svg viewBox="0 0 700 340" style={{ width: '100%', height: '100%' }}>
              {/* Radio Links */}
              {MESH_LINKS.map((link) => {
                const a = meshPeers.find((p) => p.id === link.from);
                const b = meshPeers.find((p) => p.id === link.to);
                if (!a || !b) return null;
                const bothOnline = a.online && b.online;
                const onActiveRoute =
                  simState.route.includes(a.id) &&
                  simState.route.includes(b.id) &&
                  Math.abs(simState.route.indexOf(a.id) - simState.route.indexOf(b.id)) === 1;

                return (
                  <line
                    key={`${link.from}-${link.to}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={!bothOnline ? 'rgba(255,255,255,0.08)' : onActiveRoute ? (simState.isAck ? '#34D399' : '#38BDF8') : 'rgba(56, 189, 248, 0.28)'}
                    strokeWidth={onActiveRoute ? 3.5 : 1.5}
                    strokeDasharray={!bothOnline ? '3,6' : onActiveRoute ? 'none' : '4,4'}
                  />
                );
              })}

              {/* Animated Packet Capsule */}
              {isSimRunning && activePeerPos && (
                <g
                  transform={`translate(${activePeerPos.x}, ${activePeerPos.y})`}
                  style={{ transition: `transform ${Math.max(400, speedMs - 200)}ms ease-in-out` }}
                >
                  <circle
                    r="20"
                    fill="none"
                    stroke={simState.phase === 'BUFFERED' ? '#FBBF24' : simState.isAck ? '#34D399' : '#F43F5E'}
                    strokeWidth="2"
                  >
                    <animate attributeName="r" values="14;24;14" dur="1.2s" repeatCount="indefinite" />
                  </circle>
                  <circle
                    r="8"
                    fill={simState.phase === 'BUFFERED' ? '#FBBF24' : simState.isAck ? '#34D399' : '#F43F5E'}
                    stroke="#fff"
                    strokeWidth="1.5"
                  />
                  <rect x="-52" y="-36" width="104" height="18" rx="4" fill="rgba(11,25,44,0.95)" stroke="#38BDF8" strokeWidth="1" />
                  <text x="0" y="-24" fill="#fff" fontSize="9" fontWeight="700" textAnchor="middle">
                    {simState.phase === 'BUFFERED' ? `BUFFERED ${simState.packetId}` : simState.isAck ? `ACK ${simState.packetId}` : simState.packetId}
                  </text>
                </g>
              )}

              {/* Nodes */}
              {meshPeers.map((peer) => {
                const isSelected = peer.id === selectedNodeId;
                const ringColor = !peer.online ? '#EF4444' : peer.id === 'GATEWAY-SAT-01' ? '#34D399' : '#38BDF8';
                return (
                  <g
                    key={peer.id}
                    transform={`translate(${peer.x}, ${peer.y})`}
                    onClick={() => setSelectedNodeId(peer.id)}
                    style={{ cursor: 'pointer', opacity: peer.online ? 1 : 0.45 }}
                  >
                    {isSelected && (
                      <circle r="26" fill="none" stroke="#FBBF24" strokeWidth="2" strokeDasharray="3,3" />
                    )}
                    <circle r="18" fill={peer.online ? 'rgba(22, 138, 173, 0.35)' : 'rgba(239, 68, 68, 0.25)'} stroke={ringColor} strokeWidth="2" />
                    <text x="0" y="5" fontSize="13" textAnchor="middle">{peer.icon}</text>
                    <text x="0" y="32" fill="#fff" fontSize="9.5" fontWeight="700" textAnchor="middle">{peer.shortLabel}</text>
                    <text x="0" y="43" fill={peer.online ? '#94A3B8' : '#FCA5A5'} fontSize="8" textAnchor="middle">
                      {peer.online ? (peer.bufferCount > 0 ? `Buffered: ${peer.bufferCount}` : peer.subLabel) : 'OFFLINE'}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Live Plain-English Explainer Banner */}
          <div style={{
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            background: simState.phase === 'BUFFERED' ? 'var(--color-warning-bg)' : 'var(--bg-app)',
            border: `1px solid ${simState.phase === 'BUFFERED' ? 'var(--color-warning-border)' : 'var(--border)'}`,
            display: 'flex',
            gap: '10px',
            alignItems: 'flex-start',
            fontSize: '13px'
          }}>
            <Info size={16} color={simState.phase === 'BUFFERED' ? 'var(--color-warning)' : 'var(--color-primary)'} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>What’s happening now: </strong>
              <span style={{ color: 'var(--text-secondary)' }}>{simState.explanation}</span>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Current live route status:{' '}
                {currentRoutePreview.reachable
                  ? `Reachable in ${currentRoutePreview.path.length - 1} hops (${currentRoutePreview.path.map((id) => meshPeers.find((p) => p.id === id)?.shortLabel).join(' → ')})`
                  : 'Broken — packets will buffer at the furthest reachable node until a link returns.'}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Node Inspector & Live Log */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Selected Node Card */}
          <div style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderTop: `3px solid ${selectedNode.online ? 'var(--color-primary)' : 'var(--color-danger)'}`,
            borderRadius: 'var(--radius-md)',
            padding: '16px',
            boxShadow: 'var(--shadow-card)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
              <div>
                <div style={{ fontSize: '10px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Selected Node
                </div>
                <h4 style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)', marginTop: '2px' }}>
                  {selectedNode.icon} {selectedNode.name}
                </h4>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {selectedNode.roleDescription}
                </div>
              </div>

              {selectedNode.id !== 'NODE-LOCAL-01' && (
                <button
                  type="button"
                  onClick={() => toggleNodeOnline(selectedNode.id)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: `1px solid ${selectedNode.online ? 'var(--color-danger-border)' : 'var(--color-success-border)'}`,
                    background: selectedNode.online ? 'var(--color-danger-bg)' : 'var(--color-success-bg)',
                    color: selectedNode.online ? 'var(--color-danger)' : 'var(--color-success)',
                    fontSize: '12px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    flexShrink: 0
                  }}
                >
                  <Power size={13} />
                  {selectedNode.online ? 'Take Offline' : 'Bring Online'}
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '12px' }}>
              <div style={{ background: 'var(--bg-app)', padding: '8px', borderRadius: 'var(--radius-sm)', textAlign: 'center', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Protocol</div>
                <div style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)' }}>{selectedNode.protocol}</div>
              </div>
              <div style={{ background: 'var(--bg-app)', padding: '8px', borderRadius: 'var(--radius-sm)', textAlign: 'center', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Signal</div>
                <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>{selectedNode.rssiDbm} dBm</div>
              </div>
              <div style={{ background: 'var(--bg-app)', padding: '8px', borderRadius: 'var(--radius-sm)', textAlign: 'center', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Buffer</div>
                <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--color-primary)' }}>{selectedNode.bufferCount} pkts</div>
              </div>
            </div>
          </div>

          {/* Live Relay Event Log */}
          <div style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
            padding: '16px',
            boxShadow: 'var(--shadow-card)',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h4 style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Clock size={14} color="var(--color-primary)" />
                Live Mesh Event Log
              </h4>
              <button
                type="button"
                onClick={() => applyScenario('normal')}
                style={{
                  padding: '3px 8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
                  background: 'var(--bg-app)', color: 'var(--text-secondary)', fontSize: '11px', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '4px'
                }}
              >
                <RotateCcw size={11} /> Reset All Online
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto', maxHeight: '220px', fontSize: '11px', fontFamily: 'monospace' }}>
              {liveRelayLogs.map((log, idx) => (
                <div key={idx} style={{
                  background: 'var(--bg-app)',
                  padding: '6px 8px',
                  borderRadius: '4px',
                  borderLeft: '2px solid var(--color-primary)',
                  color: 'var(--text-primary)'
                }}>
                  <span style={{ color: 'var(--text-muted)' }}>[{log.time}] </span>
                  <span>{log.text}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Send Custom Emergency Message & Audit Trail */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: '16px 20px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <h3 style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Send size={16} color="var(--color-primary)" />
          Send Emergency Message Over Mesh
        </h3>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
          Send your own alert to see it hop across the current online topology (and sync to any other open browser tabs).
        </p>

        <form onSubmit={handleBroadcastMessage} style={{ display: 'flex', gap: '10px', marginTop: '12px', flexWrap: 'wrap' }}>
          <select
            value={msgType}
            onChange={(e) => setMsgType(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          >
            <option value="EMERGENCY_SOS">Emergency SOS</option>
            <option value="HAZARD_REPORT">Hazard Report</option>
            <option value="FAMILY_PING">Family Status</option>
          </select>

          <input
            type="text"
            placeholder="Type an emergency message (e.g. Trapped on 2nd floor, need boat)..."
            value={inputMsg}
            onChange={(e) => setInputMsg(e.target.value)}
            style={{
              flex: 1,
              minWidth: '240px',
              padding: '8px 12px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          />

          <button
            type="submit"
            style={{
              padding: '8px 16px',
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              background: 'var(--color-primary)',
              color: '#fff',
              fontSize: '13px',
              fontWeight: '600',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Send size={14} /> Send via Mesh
          </button>
        </form>

        {/* Packet Audit Trail */}
        <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {meshMessages.map((msg) => {
            const isAck = msg.status === 'ACKNOWLEDGED';
            const isDelivered = msg.status === 'DELIVERED';
            return (
              <div
                key={msg.id}
                style={{
                  background: 'var(--bg-app)',
                  border: `1px solid ${isAck ? 'var(--color-success-border)' : 'var(--border)'}`,
                  borderRadius: 'var(--radius-sm)',
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                      fontSize: '10px',
                      fontWeight: '700',
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: isAck ? 'var(--color-success-bg)' : isDelivered ? 'var(--color-info-bg)' : 'var(--color-warning-bg)',
                      color: isAck ? 'var(--color-success)' : isDelivered ? 'var(--color-primary)' : 'var(--color-warning)'
                    }}>
                      {msg.status}
                    </span>
                    <strong style={{ fontSize: '13px', color: 'var(--text-primary)' }}>{msg.senderName}</strong>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>({msg.type})</span>
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {msg.id} • {msg.hops} hops • TTL {msg.ttl} • {new Date(msg.timestamp).toLocaleTimeString()}
                  </div>
                </div>

                <div style={{ fontSize: '13px', color: 'var(--text-primary)' }}>{msg.decryptedText}</div>

                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  <strong>Path:</strong> {msg.hopTrail.join(' → ')}
                </div>

                {msg.ackSignature && (
                  <div style={{ fontSize: '11px', color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <CheckCircle2 size={12} />
                    <span>Signed Gateway Receipt: <strong>{msg.ackSignature}</strong></span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Delivery Notice */}
      <div style={{
        background: 'var(--color-warning-bg)',
        border: '1px solid var(--color-warning-border)',
        borderRadius: 'var(--radius-sm)',
        padding: '10px 14px',
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        fontSize: '12px',
        color: 'var(--text-secondary)'
      }}>
        <AlertTriangle size={16} color="var(--color-warning)" style={{ flexShrink: 0 }} />
        <span>
          <strong style={{ color: 'var(--text-primary)' }}>Mesh Delivery Note:</strong>{' '}
          Peer-to-peer mesh delivery depends on at least one unbroken chain of nearby devices reaching an online gateway. When the chain breaks, packets buffer locally until a link is restored.
        </span>
      </div>
    </div>
  );
}

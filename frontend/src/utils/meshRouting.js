export const MESH_LINKS = [
  { from: 'NODE-LOCAL-01', to: 'PEER-PHONE-19', protocol: 'BLE 5.3', rangeMeters: 100 },
  { from: 'NODE-LOCAL-01', to: 'PEER-BUOY-01', protocol: 'Long-Range UHF', rangeMeters: 500 },
  { from: 'PEER-PHONE-19', to: 'PEER-DRONE-02', protocol: 'Wi-Fi Direct', rangeMeters: 250 },
  { from: 'PEER-PHONE-19', to: 'PEER-BUOY-01', protocol: 'Long-Range UHF', rangeMeters: 400 },
  { from: 'PEER-DRONE-02', to: 'PEER-BUOY-01', protocol: 'UHF / Wi-Fi', rangeMeters: 350 },
  { from: 'PEER-DRONE-02', to: 'GATEWAY-SAT-01', protocol: '5.8 GHz Microwave', rangeMeters: 1200 },
  { from: 'PEER-BUOY-01', to: 'GATEWAY-SAT-01', protocol: 'Starlink Relay Link', rangeMeters: 1500 }
];

/**
 * Finds the shortest path of online node IDs from startId to targetId using BFS.
 * Returns { reachable: boolean, path: string[], furthestNodeId: string }
 */
export function findMeshRoute(peers, links, startId = 'NODE-LOCAL-01', targetId = 'GATEWAY-SAT-01') {
  const peerMap = new Map(peers.map((p) => [p.id, p]));
  const startPeer = peerMap.get(startId);
  if (!startPeer || startPeer.online === false) {
    return { reachable: false, path: [], furthestNodeId: startId };
  }

  const adj = new Map();
  peers.forEach((p) => adj.set(p.id, []));
  links.forEach((link) => {
    if (adj.has(link.from) && adj.has(link.to)) {
      adj.get(link.from).push(link.to);
      adj.get(link.to).push(link.from);
    }
  });

  const visited = new Set([startId]);
  const queue = [[startId]];
  let furthestPath = [startId];

  while (queue.length > 0) {
    const path = queue.shift();
    const current = path[path.length - 1];

    if (current === targetId) {
      return { reachable: true, path, furthestNodeId: targetId };
    }

    if (path.length > furthestPath.length) {
      furthestPath = path;
    }

    const neighbors = adj.get(current) || [];
    for (const nextId of neighbors) {
      const nextPeer = peerMap.get(nextId);
      if (!visited.has(nextId) && nextPeer && nextPeer.online !== false) {
        visited.add(nextId);
        queue.push([...path, nextId]);
      }
    }
  }

  return {
    reachable: false,
    path: furthestPath,
    furthestNodeId: furthestPath[furthestPath.length - 1]
  };
}

export function getLinkBetween(links, nodeA, nodeB) {
  return links.find(
    (l) => (l.from === nodeA && l.to === nodeB) || (l.from === nodeB && l.to === nodeA)
  ) || null;
}

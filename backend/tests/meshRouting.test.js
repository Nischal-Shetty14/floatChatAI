import test from 'node:test';
import assert from 'node:assert/strict';
import { MESH_LINKS, findMeshRoute } from '../../frontend/src/utils/meshRouting.js';

const basePeers = [
  { id: 'NODE-LOCAL-01', online: true },
  { id: 'PEER-PHONE-19', online: true },
  { id: 'PEER-DRONE-02', online: true },
  { id: 'PEER-BUOY-01', online: true },
  { id: 'GATEWAY-SAT-01', online: true }
];

test('findMeshRoute finds shortest path when all nodes are online', () => {
  const result = findMeshRoute(basePeers, MESH_LINKS);
  assert.equal(result.reachable, true);
  assert.deepEqual(result.path, ['NODE-LOCAL-01', 'PEER-BUOY-01', 'GATEWAY-SAT-01']);
});

test('findMeshRoute reroutes around an offline relay node', () => {
  const peers = basePeers.map((p) => (p.id === 'PEER-BUOY-01' ? { ...p, online: false } : p));
  const result = findMeshRoute(peers, MESH_LINKS);
  assert.equal(result.reachable, true);
  assert.deepEqual(result.path, ['NODE-LOCAL-01', 'PEER-PHONE-19', 'PEER-DRONE-02', 'GATEWAY-SAT-01']);
});

test('findMeshRoute reports unreachable and furthest node when gateway is offline', () => {
  const peers = basePeers.map((p) => (p.id === 'GATEWAY-SAT-01' ? { ...p, online: false } : p));
  const result = findMeshRoute(peers, MESH_LINKS);
  assert.equal(result.reachable, false);
  assert.ok(result.path.length >= 2);
  assert.notEqual(result.furthestNodeId, 'GATEWAY-SAT-01');
});

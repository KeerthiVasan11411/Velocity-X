// Chamonix Alps spawn adapter.
// Preserves the original VelocityX behavior: use the midpoint safe road sample.
export function findChamonixSpawn({ samples }) {
    return samples[Math.floor(samples.length / 2)];
}

// Chamonix Alps map adapter.
// Keeps Chamonix-specific mesh classification out of the game bootstrap.
export function identifyChamonixSurfaces(root, roads, terrain, bounds, T) {
    root.traverse((m) => {
        if (!m.isMesh) return;
        const n = m.name;
        if (/customspline|CENTER_ROUTE|^traffic_|^Sun_sun|^holo|^arrow/i.test(n)) {
            m.visible = false;
            return;
        }
        if (
            /^(area[123]_road.*(?:asphalt|shortcut|wood)|insb_road_insb_road|insb_road_group3_wood)/i.test(
                n
            )
        ) {
            roads.push(m);
            bounds.union(new T.Box3().setFromObject(m));
            m.userData.chamonixCollider = true;
        } else if (/cliff|grasss|snow|sidewalk/i.test(n)) {
            terrain.push(m);
            m.userData.chamonixCollider = true;
        }
    });

    // Complete visible solid map collision selection.
    root.traverse((m) => {
        if (!m.isMesh || !m.visible || m.userData.chamonixCollider) return;
        if (/water|GODRASY|customspline|CENTER_ROUTE|^traffic_|^Sun_sun|^holo|^arrow/i.test(m.name))
            return;
        m.userData.chamonixCollider = true;
    });
}

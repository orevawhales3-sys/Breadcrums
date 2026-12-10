import type { HubId } from "./types";

export interface HubZone {
  id: string;
  name: string;
  description: string;
  isSafeDropZone: boolean;
  safeDropDeskName?: string;
}

export type TransitGraph = Record<string, Record<string, number>>;

export interface HubConfig {
  id: HubId;
  name: string;
  environmentLabel: string;
  zones: readonly HubZone[];
  transitMinutes: TransitGraph;
}

export const HUBS: Record<HubId, HubConfig> = {
  college_campus: {
    id: "college_campus",
    name: "College Campus",
    environmentLabel: "COLLEGE CAMPUS",
    zones: [
      {
        id: "cs_block",
        name: "CS Block",
        description: "Computer Science academic building and labs",
        isSafeDropZone: false,
      },
      {
        id: "library",
        name: "Library",
        description: "Central campus library and study halls",
        isSafeDropZone: true,
        safeDropDeskName: "Library Lost-and-Found Desk",
      },
      {
        id: "canteen",
        name: "Canteen",
        description: "Student food court and dining area",
        isSafeDropZone: false,
      },
      {
        id: "auditorium",
        name: "Auditorium",
        description: "Main campus auditorium and seminar foyer",
        isSafeDropZone: false,
      },
    ],
    transitMinutes: {
      cs_block: {
        library: 4,
        canteen: 5,
        auditorium: 7,
      },
      library: {
        cs_block: 4,
        canteen: 3,
        auditorium: 6,
      },
      canteen: {
        cs_block: 5,
        library: 3,
        auditorium: 4,
      },
      auditorium: {
        cs_block: 7,
        library: 6,
        canteen: 4,
      },
    },
  },
  city_metro_transit: {
    id: "city_metro_transit",
    name: "City Metro & Transit",
    environmentLabel: "CITY METRO & TRANSIT",
    zones: [
      {
        id: "central_station",
        name: "Central Station",
        description: "Main rail concourse and ticketing hall",
        isSafeDropZone: true,
        safeDropDeskName: "Central Station Lost-and-Found Desk",
      },
      {
        id: "metro_gate_b",
        name: "Metro Gate B",
        description: "Underground metro access gate B",
        isSafeDropZone: false,
      },
      {
        id: "food_plaza",
        name: "Food Plaza",
        description: "Transit concourse dining and retail court",
        isSafeDropZone: false,
      },
      {
        id: "bus_terminal",
        name: "Bus Terminal",
        description: "Intercity and local bus boarding bays",
        isSafeDropZone: false,
      },
    ],
    transitMinutes: {
      central_station: {
        metro_gate_b: 3,
        food_plaza: 5,
        bus_terminal: 8,
      },
      metro_gate_b: {
        central_station: 3,
        food_plaza: 4,
        bus_terminal: 7,
      },
      food_plaza: {
        central_station: 5,
        metro_gate_b: 4,
        bus_terminal: 4,
      },
      bus_terminal: {
        central_station: 8,
        metro_gate_b: 7,
        food_plaza: 4,
      },
    },
  },
  mega_event_arena: {
    id: "mega_event_arena",
    name: "Mega Event / Arena",
    environmentLabel: "MEGA EVENT / ARENA",
    zones: [
      {
        id: "main_stage",
        name: "Main Stage",
        description: "Primary arena floor and stage perimeter",
        isSafeDropZone: false,
      },
      {
        id: "entry_gate_1",
        name: "Entry Gate 1",
        description: "Primary security screening and ticket gate",
        isSafeDropZone: true,
        safeDropDeskName: "Entry Gate 1 Security & Lost-and-Found Desk",
      },
      {
        id: "vip_lounge",
        name: "VIP Lounge",
        description: "Hospitality deck and restricted lounge",
        isSafeDropZone: false,
      },
      {
        id: "merch_booth",
        name: "Merch Booth",
        description: "Official event merchandise concourse",
        isSafeDropZone: false,
      },
    ],
    transitMinutes: {
      main_stage: {
        entry_gate_1: 6,
        vip_lounge: 4,
        merch_booth: 5,
      },
      entry_gate_1: {
        main_stage: 6,
        vip_lounge: 7,
        merch_booth: 3,
      },
      vip_lounge: {
        main_stage: 4,
        entry_gate_1: 7,
        merch_booth: 5,
      },
      merch_booth: {
        main_stage: 5,
        entry_gate_1: 3,
        vip_lounge: 5,
      },
    },
  },
};

export const HUB_LIST: readonly HubConfig[] = [
  HUBS.college_campus,
  HUBS.city_metro_transit,
  HUBS.mega_event_arena,
];

export function isValidHubId(value: string): value is HubId {
  return Object.prototype.hasOwnProperty.call(HUBS, value);
}

export function getHubById(hubId: HubId): HubConfig {
  return HUBS[hubId];
}

export function isValidZoneForHub(hubId: HubId, zoneId: string): boolean {
  return HUBS[hubId].zones.some((zone) => zone.id === zoneId);
}

export function getZoneById(hubId: HubId, zoneId: string): HubZone | undefined {
  return HUBS[hubId].zones.find((zone) => zone.id === zoneId);
}

export function getSafeDropZonesForHub(hubId: HubId): readonly HubZone[] {
  return HUBS[hubId].zones.filter(
    (zone) => zone.isSafeDropZone && Boolean(zone.safeDropDeskName?.trim())
  );
}

/**
 * Returns the shortest transit time in minutes between two zones within a hub,
 * 0 if both zones are identical, or null if the hub or either zone is invalid/unreachable.
 */
export function getTransitMinutes(
  hubId: HubId,
  fromZoneId: string,
  toZoneId: string
): number | null {
  if (!isValidZoneForHub(hubId, fromZoneId) || !isValidZoneForHub(hubId, toZoneId)) {
    return null;
  }

  if (fromZoneId === toZoneId) {
    return 0;
  }

  const graph = HUBS[hubId].transitMinutes;
  const direct = graph[fromZoneId]?.[toZoneId];
  if (typeof direct === "number") {
    return direct;
  }

  const distances = new Map<string, number>();
  const unvisited = new Set<string>(HUBS[hubId].zones.map((z) => z.id));

  for (const zoneId of unvisited) {
    distances.set(zoneId, zoneId === fromZoneId ? 0 : Infinity);
  }

  while (unvisited.size > 0) {
    let current: string | null = null;
    let smallestDistance = Infinity;

    for (const candidate of unvisited) {
      const dist = distances.get(candidate) ?? Infinity;
      if (dist < smallestDistance) {
        smallestDistance = dist;
        current = candidate;
      }
    }

    if (current === null || smallestDistance === Infinity) {
      break;
    }

    if (current === toZoneId) {
      return smallestDistance;
    }

    unvisited.delete(current);

    const neighbors = graph[current] ?? {};
    for (const [neighbor, weight] of Object.entries(neighbors)) {
      if (!unvisited.has(neighbor)) {
        continue;
      }
      const nextDist = smallestDistance + weight;
      if (nextDist < (distances.get(neighbor) ?? Infinity)) {
        distances.set(neighbor, nextDist);
      }
    }
  }

  return null;
}

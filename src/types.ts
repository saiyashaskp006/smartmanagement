export type Staff = {
  id: string;
  badgeId: string;
  name: string;
  role: string;
};

export type Room = {
  id: string;
  name: string;
  species: string;
  temperature: number;
  humidity: number;
};

export type Cage = {
  id: string;
  code: string;
  roomId: string;
  species: string;
  count: number;
  lastCheck: string;
  notes: string;
  room: { name: string };
};

export type Protocol = {
  id: string;
  code: string;
  title: string;
  pi: string;
  expiresAt: string;
  animalCount: number;
  quota: number;
};

export type Alert = {
  id: string;
  type: string;
  title: string;
  description: string;
  severity: string;
  acknowledged: boolean;
  createdAt: string;
};

export type ComplianceLog = {
  id: string;
  category: string;
  targetId: string;
  targetLabel: string;
  details: string;
  recordedAt: string;
  staff: { name: string; role: string; badgeId: string } | null;
};

export type NotificationDelivery = {
  id: string;
  alertId: string;
  channel: string;
  deviceLabel: string;
  status: string;
  error: string | null;
  createdAt: string;
  alert: { title: string };
};

export type Bootstrap = {
  rooms: Room[];
  protocols: Protocol[];
  alerts: Alert[];
  logs: ComplianceLog[];
  staff: Staff[];
  cages: Cage[];
  subscriptions: number;
  deliveries: NotificationDelivery[];
};

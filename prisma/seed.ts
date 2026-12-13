import { PrismaClient } from "@prisma/client";
import { randomBytes, randomInt, scryptSync } from "node:crypto";

const prisma = new PrismaClient();
const now = new Date();
const daysFromNow = (days: number) => new Date(now.getTime() + days * 86_400_000);
const hashPin = (value: string) => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(value, salt, 64).toString("hex")}`;
};

async function main() {
  const demoPin = process.env.DEMO_STAFF_PIN;
  if (demoPin && !/^\d{4}$/.test(demoPin)) {
    throw new Error("DEMO_STAFF_PIN must contain exactly four digits.");
  }
  const staff = [
    { id: "staff-admin", badgeId: "VC-001", name: "Ananya Rao", role: "Admin", email: "ananya@example.org" },
    { id: "staff-vet", badgeId: "VC-014", name: "Dr. Meera Iyer", role: "Lab Vet", email: "meera@example.org" },
    { id: "staff-pi", badgeId: "VC-027", name: "Dr. Arjun Sen", role: "PI", email: "arjun@example.org" },
    { id: "staff-tech", badgeId: "VC-032", name: "Kavita Das", role: "Technician", email: "kavita@example.org" },
  ];
  for (const person of staff) {
    const existing = await prisma.staffCredential.findUnique({
      where: { id: person.id },
      select: { id: true },
    });
    if (existing) {
      await prisma.staffCredential.update({
        where: { id: person.id },
        data: { badgeId: person.badgeId, name: person.name, role: person.role, email: person.email },
      });
      continue;
    }
    const initialPin = demoPin ?? String(randomInt(1000, 10000));
    await prisma.staffCredential.create({ data: { ...person, pinHash: hashPin(initialPin) } });
    console.log(`Initial PIN for ${person.badgeId} (${person.role}): ${initialPin}`);
  }

  const rooms = [
    { id: "room-a", name: "Room A · Rodents", species: "Mice & rats", temperature: 22.1, humidity: 52 },
    { id: "room-b", name: "Room B · Rabbits", species: "Rabbits", temperature: 23.4, humidity: 48 },
    { id: "room-c", name: "Room C · Quarantine", species: "Quarantine", temperature: 21.8, humidity: 50 },
  ];
  for (const room of rooms) {
    await prisma.room.upsert({ where: { id: room.id }, update: room, create: room });
  }

  const cages = [
    { id: "cage-a1", code: "RA-R1-C01", roomId: "room-a", species: "C57BL/6 mice", count: 5, lastCheck: new Date(now.getTime() - 3_600_000), notes: "Routine observation" },
    { id: "cage-a2", code: "RA-R1-C02", roomId: "room-a", species: "Wistar rats", count: 3, lastCheck: new Date(now.getTime() - 8_100_000), notes: "Water bottle checked" },
    { id: "cage-a3", code: "RA-R2-C04", roomId: "room-a", species: "C57BL/6 mice", count: 4, lastCheck: new Date(now.getTime() - 28_800_000), notes: "Observation due" },
    { id: "cage-b1", code: "RB-R1-C01", roomId: "room-b", species: "New Zealand White", count: 2, lastCheck: new Date(now.getTime() - 5_400_000), notes: "Routine observation" },
    { id: "cage-b2", code: "RB-R1-C03", roomId: "room-b", species: "New Zealand White", count: 2, lastCheck: new Date(now.getTime() - 10_800_000), notes: "Enrichment verified" },
  ];
  for (const cage of cages) {
    await prisma.cage.upsert({ where: { id: cage.id }, update: cage, create: cage });
  }

  const protocols = [
    { id: "protocol-009", code: "IAEC/2026/009", title: "Neurobiology of stress response", pi: "Dr. Arjun Sen", expiresAt: daysFromNow(18), animalCount: 92, quota: 100 },
    { id: "protocol-014", code: "IAEC/2026/014", title: "Preclinical safety observations", pi: "Dr. Meera Iyer", expiresAt: daysFromNow(96), animalCount: 54, quota: 80 },
    { id: "protocol-021", code: "IAEC/2026/021", title: "Metabolic response study", pi: "Dr. R. Nair", expiresAt: daysFromNow(142), animalCount: 36, quota: 60 },
  ];
  for (const protocol of protocols) {
    await prisma.protocol.upsert({ where: { id: protocol.id }, update: protocol, create: protocol });
  }

  if ((await prisma.complianceLog.count()) === 0) {
    await prisma.complianceLog.createMany({
      data: [
        { category: "Room environment", targetId: "room-a", targetLabel: "Room A · Rodents", details: "Temperature 22.1°C · Humidity 52%", recordedAt: new Date(now.getTime() - 28 * 60_000), staffId: "staff-tech" },
        { category: "Cage observation", targetId: "cage-a1", targetLabel: "RA-R1-C01", details: "Routine check complete · Animals active", recordedAt: new Date(now.getTime() - 85 * 60_000), staffId: "staff-vet" },
      ],
    });
  }

  if ((await prisma.alert.count()) === 0) {
    await prisma.alert.createMany({
      data: [
        { sourceKey: "protocol:IAEC/2026/009", type: "protocol", title: "Protocol renewal approaching", description: "IAEC/2026/009 expires in 18 days. Review renewal requirements with the IAEC.", severity: "warning", createdAt: new Date(now.getTime() - 3_600_000) },
        { sourceKey: "quota:IAEC/2026/009", type: "quota", title: "Animal quota at 92%", description: "IAEC/2026/009 has 92 of 100 approved animals allocated.", severity: "warning", createdAt: new Date(now.getTime() - 7_200_000) },
      ],
    });
  }

  console.log("Seed ready. Initial PINs are unique unless DEMO_STAFF_PIN was explicitly configured.");
}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());

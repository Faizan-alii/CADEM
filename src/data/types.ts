// A LOCAL DEVICE profile. The id is generated on this device and does not prove a real-world
// identity. It is not a verified organizational rescuer account.
export type RescuerProfile = {
  id: string;
  displayName: string;
  role: string | null;
  createdAt: string; // UTC, ISO 8601
  updatedAt: string; // UTC, ISO 8601
};

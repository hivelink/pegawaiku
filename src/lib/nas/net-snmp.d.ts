// Deklarasi minimal untuk pustaka net-snmp (tanpa paket @types); hanya bagian yang dipakai modul NAS.
declare module "net-snmp" {
  const snmp: {
    Version2c: number;
    Version3: number;
    SecurityLevel: { noAuthNoPriv: number; authNoPriv: number; authPriv: number };
    AuthProtocols: { md5: number; sha: number };
    PrivProtocols: { des: number; aes: number };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createSession(target: string, community: string, options?: Record<string, unknown>): any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createV3Session(target: string, user: Record<string, unknown>, options?: Record<string, unknown>): any;
    isVarbindError(vb: unknown): boolean;
  };
  export default snmp;
}

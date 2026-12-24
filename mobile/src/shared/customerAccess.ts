export type CustomerAccess = "active" | "p2p" | "account";

export function customerAccess(user: { active: boolean; p2pSuspended?: boolean }): CustomerAccess {
  return !user.active ? "account" : user.p2pSuspended ? "p2p" : "active";
}

export const accessLabels = {
  active: "Active",
  p2p: "P2P suspended",
  account: "Account suspended",
};

export function accessOptions(current: CustomerAccess) {
  const options = [
    {
      id: "p2p",
      title: "P2P only",
      description: current === "account"
        ? "They can sign in again. P2P stays blocked and their products stay hidden."
        : "Block buying, selling and open orders. Hide their products. Chats outside P2P still work.",
      action: current === "account" ? "Allow sign-in, keep P2P blocked" : "Suspend P2P",
    },
    {
      id: "account",
      title: "Whole account",
      description: "Sign them out on all devices and block sign-in, including P2P.",
      action: "Suspend account",
    },
    {
      id: "active",
      title: "Restore access",
      description: "Remove the admin suspension. Any automatic cancellation pause still applies.",
      action: "Restore access",
    },
  ] as const;
  return options.filter(option => option.id !== current);
}

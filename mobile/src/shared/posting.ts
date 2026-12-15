export function postingPrompt(group: { name: string; adminsOnly?: boolean }) {
  return group.adminsOnly
    ? { title: "Allow everyone to send messages?", message: "All members of " + group.name + " will be able to post.", ok: "Allow everyone" }
    : { title: "Only admins can send messages?", message: "Other members of " + group.name + " will still be able to read messages.", ok: "Admins only" };
}

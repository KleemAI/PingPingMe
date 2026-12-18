type Person = { id: string; name: string; username?: string };
type Call = {
  id: string;
  state: string;
  groupId?: string;
  participants: { userId: string; name: string; state: string }[];
};
type Api = {
  invitees(id: string, query: string): Promise<{ people: Person[]; canInvite?: boolean }>;
  invite(id: string, userId: string): Promise<unknown>;
};

// Expo and Next resolve different React installations. Use the renderer's hooks.
export function createCallPicker({ useState, useEffect, useRef }: Pick<typeof import("react"), "useState" | "useEffect" | "useRef">) {
  return function useCallPicker(call: Call, api: Api) {
    const [query, setQuery] = useState("");
    const [rows, setRows] = useState<Person[]>([]);
    const [picked, setPicked] = useState<Person[]>([]);
    const [sent, setSent] = useState<string[]>([]);
    const [status, setStatus] = useState("Loading contacts…");
    const [feedback, setFeedback] = useState("");
    const [busy, setBusy] = useState(false);
    const mounted = useRef(false);
    const sending = useRef(false);
    const [confirmed, setConfirmed] = useState(false);
    const active = call.state === "active" || (call.state === "ringing" && confirmed);
    const ringing = call.participants.filter(p => p.state === "ringing");
    const unavailable = new Set(call.participants
      .filter(p => ["accepted", "ringing", "removed"].includes(p.state)).map(p => p.userId));
    const eligible = (p: Person) => !unavailable.has(p.id) && !sent.includes(p.id);
    const selected = picked.filter(eligible);
    const term = query.trim();

    useEffect(() => {
      mounted.current = true;
      return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
      let live = true;
      let timer: ReturnType<typeof setTimeout>;
      async function load() {
        try {
          const { people, canInvite } = await api.invitees(call.id, term);
          if (!live) return;
          if (canInvite) setConfirmed(true);
          setRows(people);
          setStatus("");
          // A missed socket update must not leave the caller stuck at "ringing".
          if (!active && !canInvite) timer = setTimeout(load, 2000);
        } catch (error) {
          if (live) setStatus(error instanceof Error ? error.message : "Could not load contacts");
        }
      }
      timer = setTimeout(load, term ? 180 : 0);
      return () => { live = false; clearTimeout(timer); };
    }, [api, call.id, active, term]);

    function search(value: string) {
      if (value.trim() !== term) {
        setRows([]);
        setStatus("Searching…");
      }
      setQuery(value);
    }

    function toggle(person: Person) {
      if (sending.current) return;
      setFeedback("");
      setPicked(list => list.some(p => p.id === person.id)
        ? list.filter(p => p.id !== person.id) : [...list, person]);
    }

    async function invite() {
      if (sending.current || !active || !selected.length) return;
      sending.current = true;
      setBusy(true);
      const errors: string[] = [];
      const invited: string[] = [];
      for (const person of selected) {
        if (!mounted.current) return;
        setFeedback("Calling " + person.name + "…");
        try {
          await api.invite(call.id, person.id);
          invited.push(person.name);
          setSent(list => [...list, person.id]);
          setPicked(list => list.filter(p => p.id !== person.id));
        } catch (error) {
          errors.push(person.name + " — " + (error instanceof Error ? error.message : "Invitation failed"));
        }
      }
      if (!mounted.current) return;
      if (!errors.length) search("");
      setFeedback(errors.length ? errors.join("\n") : "Invited " + invited.join(", "));
      sending.current = false;
      setBusy(false);
    }

    const people = rows.filter(eligible);
    return { active, query, search, selected, toggle, people, busy, invite, feedback, ringing,
      hint: status || (people.length ? "" : term || call.groupId ? "No available matches" : "Search by name or username") };
  };
}

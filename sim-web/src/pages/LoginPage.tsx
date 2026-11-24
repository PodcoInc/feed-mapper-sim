import { useState } from 'react';
import { errorText, sim } from '../api/client';
import { Button, Card, ErrorBanner, inputClass } from '../components/ui';

/** The tester's sign-in (SIM_AUTH=on): the simulator's own, not an app user's. */
export function LoginPage({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await sim.login(name.trim(), password);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto mt-16 max-w-sm">
      <Card header={<span className="font-medium">Sign in to the simulator</span>}>
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="flex flex-col gap-1">
            Name
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoFocus />
          </label>
          <label className="flex flex-col gap-1">
            Password
            <input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <Button type="submit" loading={busy} className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
    </div>
  );
}

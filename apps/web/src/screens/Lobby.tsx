import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { MAX_CARDS, MAX_PLAYERS, MIN_CARDS } from '@rollhouse/rules';
import {
  TINT_IDS,
  type TintId,
  type Lobby as LobbyState,
  type LobbySettings,
  MSG_TINT,
  MSG_SETTINGS,
  MSG_START,
  type SettingsIntent,
} from '@rollhouse/shared';
import { Avatar } from '../Avatar';
import { BrandBar } from '../Brand';
import { Choice } from '../Choice';
import { devCosmetics } from '../cosmetics/devCosmetics';
import { resolveEquipped } from '../cosmetics/look';
import { DiceTray } from '../dice/DiceTray';
import { tintOf, tintVars } from '../tint';
import { saveTint } from '../tintPrefs';
import { CheckIcon, CrownIcon } from '../icons';
import { earnLine } from '../payoutView';
import { Inventory } from '../shop/Inventory';
import { Shop } from '../shop/Shop';
import { lookLine } from '../shop/shopView';
import { useWallet } from '../shop/WalletContext';
import { WalletPanel } from '../shop/WalletPanel';
import { TINTS } from '../theme/palette';
import { SPRING } from '../theme/motion';
import { usePrefs } from '../theme/prefs';
import type { Table } from '../useTable';
import './lobby.css';

interface Props {
  lobby: LobbyState;
  table: Table;
  userId: string;
  cdnBase: string;
}

/** The dice that sit in the lobby's tray, wearing whatever you wear. */
const SHOWN = [5, 3, 6, 2, 4];
const NONE_HELD = [false, false, false, false, false];
const nothing = () => {};

/** A round swatch per tint. Tints someone else has are marked with their initial. */
function TintPicker(props: {
  value: TintId;
  takenBy: Map<TintId, string>;
  onChange: (f: TintId) => void;
}) {
  const { theme } = usePrefs();
  return (
    <fieldset className="choice">
      <legend className="sr-only">Color</legend>
      <div className="tints">
        {TINT_IDS.map((id) => {
          const owner = props.takenBy.get(id);
          const on = props.value === id;
          return (
            <button
              key={id}
              type="button"
              className="tint"
              title={owner ? `${TINTS[id].name}, taken by ${owner}` : TINTS[id].name}
              style={tintVars(id, theme)}
              aria-pressed={on}
              disabled={owner !== undefined}
              onClick={() => props.onChange(id)}
            >
              <motion.span
                className="swatch"
                aria-hidden="true"
                animate={{ scale: on ? 1.08 : 1 }}
                transition={SPRING.pop}
              >
                {on ? <CheckIcon /> : owner?.slice(0, 1).toUpperCase()}
              </motion.span>
              <span className="sr-only">
                {TINTS[id].name}
                {owner && ` (taken by ${owner})`}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The game being set up, in a few words: what the narrow screen shows before "Change". */
function summaryOf(s: LobbySettings): { cards: string; style: string } {
  const cards = `${s.cardsPerPlayer} ${s.cardsPerPlayer === 1 ? 'card' : 'cards'} each`;
  const style =
    s.playStyle === 'together'
      ? 'Everyone at once'
      : `Take turns, ${s.turnOrder === 'random' ? 'random order' : 'as seated'}`;
  return {
    cards,
    style: s.cardsPerPlayer > 1 && s.multipliers ? `${style}, multipliers on` : style,
  };
}

export function Lobby({ lobby, table, userId, cdnBase }: Props) {
  const wallet = useWallet();
  // Which screen of the lobby is showing: the table itself, the shop, or what you own.
  const [view, setView] = useState<'table' | 'shop' | 'inventory'>('table');
  const [changing, setChanging] = useState(false);
  const me = lobby.seats.find((seat) => seat.user.id === userId);
  const takenBy = new Map(
    lobby.seats.filter((seat) => seat !== me).map((seat) => [seat.tint, seat.user.name] as const),
  );
  const pickTint = (tint: TintId) => {
    saveTint(tint);
    table.send(MSG_TINT, { tint });
  };
  const isHost = lobby.hostId === userId;
  const host = lobby.seats.find((s) => s.user.id === lobby.hostId);
  const s = lobby.settings;
  const set = (change: SettingsIntent) => table.send(MSG_SETTINGS, change);
  const cards = Array.from({ length: MAX_CARDS - MIN_CARDS + 1 }, (_, i) => MIN_CARDS + i);
  const open = MAX_PLAYERS - lobby.seats.length;
  const summary = summaryOf(s);

  if (view === 'shop')
    return (
      <Shop
        wallet={wallet}
        send={table.send}
        onClose={() => setView('table')}
        onInventory={() => setView('inventory')}
      />
    );
  if (view === 'inventory')
    return (
      <Inventory
        wallet={wallet}
        send={table.send}
        onClose={() => setView('table')}
        onShop={() => setView('shop')}
      />
    );

  return (
    <>
      <BrandBar />
      <main className="screen lobby">
        <section className="lobby-table" aria-labelledby="seats-heading">
          <h2 id="seats-heading" className="sr-only">
            At the table ({lobby.seats.length}/{MAX_PLAYERS})
          </h2>
          <ul className={lobby.seats.length > 5 ? 'seats crowded' : 'seats'}>
            <AnimatePresence initial={false}>
              {lobby.seats.map((seat) => (
                <motion.li
                  key={seat.user.id}
                  layout
                  className={`seat${seat.connected ? '' : ' away'}`}
                  initial={{ opacity: 0, scale: 0.6, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={SPRING.pop}
                >
                  <span className="seat-face">
                    <Avatar user={seat.user} cdnBase={cdnBase} tint={seat.tint} />
                    {seat.user.id === lobby.hostId && (
                      <span className="crown" role="img" aria-label="host" title="Host">
                        <CrownIcon />
                      </span>
                    )}
                  </span>
                  <span className="seat-name">
                    {seat.user.name}
                    {lookLine(seat.equipped) && (
                      <span className="seat-look quiet">{lookLine(seat.equipped)}</span>
                    )}
                  </span>
                  <span className="seat-tags">
                    {seat.user.id === userId && <span className="badge">you</span>}
                    {!seat.connected && <span className="badge">away</span>}
                  </span>
                </motion.li>
              ))}
              {open > 0 && (
                <motion.li key="open" layout className="seat open" aria-hidden="true">
                  <span className="seat-face empty" />
                  <span className="seat-name quiet">Open seat</span>
                </motion.li>
              )}
            </AnimatePresence>
          </ul>
          {lobby.spectators.length > 0 && (
            <p className="quiet">Watching: {lobby.spectators.map((u) => u.name).join(', ')}</p>
          )}
          {/* A picture of your dice, not controls: out of reach of pointers and screen readers. */}
          <div className="lobby-tray" aria-hidden="true" inert>
            <DiceTray
              wide
              values={SHOWN}
              held={NONE_HELD}
              roll={null}
              rolling={false}
              onToggle={null}
              onSettled={nothing}
              hue={tintOf(me?.tint ?? host?.tint).hue}
              equipped={resolveEquipped(me?.equipped, devCosmetics())}
            />
          </div>
          {me && (
            <div className="lobby-color">
              <h3>Your color: {TINTS[me.tint].name}</h3>
              <TintPicker value={me.tint} takenBy={takenBy} onChange={pickTint} />
            </div>
          )}
        </section>

        <div className="lobby-side">
          <section className="panel game-panel">
            <h2>Tonight’s game</h2>
            <div className="game-summary">
              <p>
                {summary.cards}
                <span className="quiet">{summary.style}</span>
              </p>
              <button
                type="button"
                aria-expanded={changing}
                aria-controls="game-settings"
                onClick={() => setChanging((c) => !c)}
              >
                {changing ? 'Done' : isHost ? 'Change' : 'Details'}
              </button>
            </div>
            <div id="game-settings" className={`game-settings${changing ? ' open' : ''}`}>
              <Choice<number>
                label="Cards each"
                value={s.cardsPerPlayer}
                options={cards.map((n) => ({ value: n, label: String(n) }))}
                disabled={!isHost}
                onChange={(cardsPerPlayer) => set({ cardsPerPlayer })}
              />
              <Choice<LobbySettings['playStyle']>
                label="Play style"
                value={s.playStyle}
                options={[
                  { value: 'turns', label: 'Take turns' },
                  { value: 'together', label: 'Everyone at once' },
                ]}
                disabled={!isHost}
                onChange={(playStyle) => set({ playStyle })}
              />
              {s.playStyle === 'turns' && (
                <Choice<LobbySettings['turnOrder']>
                  label="Turn order"
                  value={s.turnOrder}
                  options={[
                    { value: 'fixed', label: 'As seated' },
                    { value: 'random', label: 'Random' },
                  ]}
                  disabled={!isHost}
                  onChange={(turnOrder) => set({ turnOrder })}
                />
              )}
              {s.cardsPerPlayer > 1 && (
                <Choice<boolean>
                  label="Multipliers (card 2 counts double, card 3 triple…)"
                  value={s.multipliers}
                  options={[
                    { value: true, label: 'On' },
                    { value: false, label: 'Off' },
                  ]}
                  disabled={!isHost}
                  onChange={(multipliers) => set({ multipliers })}
                />
              )}
            </div>
          </section>

          {/* On a narrow screen this is pinned to the foot, so Start is never off screen. */}
          <div className="lobby-dock">
            {wallet?.canBuy && (
              <button
                type="button"
                className="dock-shop"
                aria-label="Open the shop"
                onClick={() => setView('shop')}
              >
                Shop
              </button>
            )}
            {wallet?.canBuy && (
              <button
                type="button"
                className="dock-shop"
                aria-label="Open your inventory"
                onClick={() => setView('inventory')}
              >
                Inventory
              </button>
            )}
            {isHost ? (
              <button
                type="button"
                className="primary big start"
                onClick={() => table.send(MSG_START)}
              >
                Start game
              </button>
            ) : (
              <p className="waiting">
                Waiting for {host?.user.name ?? 'the host'} to start
                <span className="dots" aria-hidden="true">
                  <span>.</span>
                  <span>.</span>
                  <span>.</span>
                </span>
              </p>
            )}
          </div>

          <WalletPanel
            wallet={wallet}
            how={earnLine(s.cardsPerPlayer, lobby.seats.length)}
            onShop={() => setView('shop')}
            onInventory={() => setView('inventory')}
          />
        </div>
      </main>
    </>
  );
}

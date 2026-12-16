import { MSG_EQUIP, type ShopEntry, type WalletMessage } from '@rollhouse/shared';
import { BrandBar } from '../Brand';
import { CauldronCoinIcon, CheckIcon } from '../icons';
import { haveLabel } from '../powers/powersView';
import { ItemPreview } from './ItemPreview';
import { isEmptyInventory, powersHeld, shelves, wornNow } from './inventoryView';
import { RARITY_LABEL } from './shopView';
import './shop.css';
import './inventory.css';

type Send = (type: string, body?: unknown) => void;

interface CardProps {
  entry: ShopEntry;
  worn: boolean;
  send: Send;
}

/** One thing you own: what it is, whether you have it on, and the button to change that. */
function OwnedCard({ entry, worn, send }: CardProps) {
  return (
    <li
      className="shop-card"
      data-testid={`owned-${entry.id}`}
      data-state={worn ? 'worn' : 'owned'}
      data-rarity={entry.rarity}
    >
      <ItemPreview entry={entry} />
      <div className="card-head">
        <h4>{entry.name}</h4>
        <span className="rarity">{RARITY_LABEL[entry.rarity]}</span>
      </div>
      <p className="card-blurb">{entry.blurb}</p>
      <p className="state" data-testid={`owned-state-${entry.id}`}>
        {(worn || entry.slot === null) && <CheckIcon />}
        {entry.slot === null ? 'In your reaction tray' : worn ? 'Wearing it' : 'In your bag'}
      </p>
      {entry.slot !== null && (
        <div className="card-actions">
          <button
            type="button"
            aria-pressed={worn}
            aria-label={`${worn ? 'Take off' : 'Wear'} ${entry.name}`}
            onClick={() => send(MSG_EQUIP, { slot: entry.slot, item: worn ? null : entry.id })}
          >
            {worn ? 'Take off' : 'Wear it'}
          </button>
        </div>
      )}
    </li>
  );
}

interface Props {
  wallet: WalletMessage | null;
  send: Send;
  onClose: () => void;
  onShop: () => void;
}

/**
 * Everything you own and what you have on, opened from the lobby. Wearing is only allowed before
 * a game starts, which is the only time this screen can be opened.
 */
export function Inventory({ wallet, send, onClose, onShop }: Props) {
  return (
    <>
      <BrandBar />
      <main className="screen shop inventory">
        <header className="shop-head">
          <button type="button" onClick={onClose}>
            Back to the table
          </button>
          <h2>Your things</h2>
          <button type="button" onClick={onShop}>
            Open the shop
          </button>
        </header>
        {!wallet?.canBuy ? (
          <p className="panel">Guests have no things to keep. Sign in with Discord to collect.</p>
        ) : isEmptyInventory(wallet) ? (
          <section className="panel inventory-empty" aria-labelledby="h-empty">
            <h3 id="h-empty">Nothing yet</h3>
            <p>
              Finish a game to earn coins, then spend them in the shop. What you buy shows up here.
            </p>
            <p className="balance">
              <CauldronCoinIcon />
              <span className="amount">{wallet.balance}</span>
              <span className="quiet">{wallet.balance === 1 ? 'coin' : 'coins'}</span>
            </p>
          </section>
        ) : (
          <Contents wallet={wallet} send={send} />
        )}
      </main>
    </>
  );
}

function Contents({ wallet, send }: { wallet: WalletMessage; send: Send }) {
  const worn = new Set(Object.values(wallet.equipped));
  const held = powersHeld(wallet);
  return (
    <>
      <section className="panel wearing" aria-labelledby="h-wearing">
        <h3 id="h-wearing">Wearing now</h3>
        <ul className="wearing-list">
          {wornNow(wallet).map(({ slot, label, entry }) => (
            <li key={slot} data-testid={`wearing-${slot}`}>
              <span className="wearing-slot quiet">{label}</span>
              <span className="wearing-item">{entry?.name ?? 'Default look'}</span>
              {entry && (
                <button
                  type="button"
                  aria-label={`Take off ${entry.name}`}
                  onClick={() => send(MSG_EQUIP, { slot, item: null })}
                >
                  Take off
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {shelves(wallet).map((shelf) => (
        <section key={shelf.key} className="shop-section" aria-labelledby={`h-own-${shelf.key}`}>
          <h3 id={`h-own-${shelf.key}`}>{shelf.title}</h3>
          <ul className="shop-grid">
            {shelf.entries.map((entry) => (
              <OwnedCard key={entry.id} entry={entry} worn={worn.has(entry.id)} send={send} />
            ))}
          </ul>
        </section>
      ))}
      {held.length > 0 && (
        <section className="shop-section" aria-labelledby="h-own-powers">
          <h3 id="h-own-powers">Super powers</h3>
          <p className="quiet">One use each. Use them from the table during a game.</p>
          <ul className="power-list">
            {held.map(({ power, count }) => (
              <li key={power.id} data-testid={`held-${power.id}`}>
                <span className="power-name">{power.name}</span>
                <span className="have">{haveLabel(count)}</span>
                <span className="quiet">{power.blurb}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

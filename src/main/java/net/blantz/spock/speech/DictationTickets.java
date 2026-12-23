/*
 * Copyright (C) 2026 Brian Lantz
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
 * PARTICULAR PURPOSE. See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along with
 * this program. If not, see <https://www.gnu.org/licenses/>.
 */
package net.blantz.spock.speech;

import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

/**
 * Tickets for the dictation socket (spock#19). A browser can't send the reverse proxy's sign-in on
 * a WebSocket, so the proxy lets {@code /api/stt} through unsigned; the page first asks for a
 * ticket over an ordinary request, which the sign-in does cover, and opens the socket with it. A
 * ticket works once, within {@link #LIFE}.
 */
@Component
public class DictationTickets {

  /** How long a ticket can be used after it was given out. */
  static final Duration LIFE = Duration.ofSeconds(60);

  /** Tickets kept at once; past it the unused ones are dropped (their pages ask again). */
  static final int MAX = 200;

  private record Ticket(String user, long expires) {}

  private final Map<String, Ticket> open = new ConcurrentHashMap<>();
  private final SecureRandom random = new SecureRandom();
  private final LongSupplier clock;

  /** Creates the tickets on the system clock. */
  public DictationTickets() {
    this(System::currentTimeMillis);
  }

  DictationTickets(final LongSupplier clock) {
    this.clock = clock;
  }

  /**
   * Gives out a ticket.
   *
   * @param user whose dictation it is for
   * @return the ticket, to be sent as the socket's {@code ticket} parameter
   */
  public String issue(final String user) {
    final long now = clock.getAsLong();
    open.values().removeIf(t -> t.expires() < now);
    if (open.size() >= MAX) open.clear();
    final byte[] bytes = new byte[24];
    random.nextBytes(bytes);
    final String ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    open.put(ticket, new Ticket(user, now + LIFE.toMillis()));
    return ticket;
  }

  /**
   * Uses a ticket up.
   *
   * @param ticket what the socket's request carried; may be null
   * @return whose it was, or empty for one that is unknown, used or too old
   */
  public Optional<String> redeem(final @Nullable String ticket) {
    if (ticket == null) return Optional.empty();
    final Ticket found = open.remove(ticket);
    if (found == null || found.expires() < clock.getAsLong()) return Optional.empty();
    return Optional.of(found.user());
  }

  /** How many tickets are waiting to be used. */
  int waiting() {
    return open.size();
  }
}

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

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class DictationTicketsTest {

  private final AtomicLong now = new AtomicLong(5_000);
  private final DictationTickets tickets = new DictationTickets(now::get);

  @Test
  void aTicketWorksOnce_forWhoAskedForIt() {
    final String ticket = tickets.issue("brian");
    assertThat(ticket).hasSize(32).matches("[A-Za-z0-9_-]+");
    assertThat(tickets.redeem(ticket)).contains("brian");
    assertThat(tickets.redeem(ticket)).isEmpty();
  }

  @Test
  void unknownOrMissingTickets_areRefused() {
    tickets.issue("brian");
    assertThat(tickets.redeem("nope")).isEmpty();
    assertThat(tickets.redeem(null)).isEmpty();
    assertThat(tickets.waiting()).isEqualTo(1);
  }

  @Test
  void aTicketLastsItsLifeAndNoLonger() {
    final String onTime = tickets.issue("a");
    final String late = tickets.issue("b");
    now.addAndGet(DictationTickets.LIFE.toMillis());
    assertThat(tickets.redeem(onTime)).contains("a");
    now.addAndGet(1);
    assertThat(tickets.redeem(late)).isEmpty();
  }

  @Test
  void oldTicketsAreClearedWhenANewOneIsGiven() {
    tickets.issue("old");
    now.addAndGet(DictationTickets.LIFE.toMillis());
    tickets.issue("edge");
    assertThat(tickets.waiting()).isEqualTo(2);
    now.addAndGet(1);
    tickets.issue("new");
    assertThat(tickets.waiting()).isEqualTo(2);
  }

  @Test
  void pastTheMost_theUnusedOnesAreDropped() {
    final Set<String> all = new HashSet<>();
    String first = "";
    for (int i = 0; i < DictationTickets.MAX; i++) {
      final String ticket = tickets.issue("u" + i);
      if (i == 0) first = ticket;
      all.add(ticket);
    }
    assertThat(all).hasSize(DictationTickets.MAX);
    assertThat(tickets.waiting()).isEqualTo(DictationTickets.MAX);
    final String next = tickets.issue("last");
    assertThat(tickets.waiting()).isEqualTo(1);
    assertThat(tickets.redeem(first)).isEmpty();
    assertThat(tickets.redeem(next)).contains("last");
  }

  @Test
  void theServicesOwnTickets_useTheRealClock() {
    final DictationTickets real = new DictationTickets();
    assertThat(real.redeem(real.issue("x"))).contains("x");
  }
}

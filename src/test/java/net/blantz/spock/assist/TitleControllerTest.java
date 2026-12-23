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
package net.blantz.spock.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class TitleControllerTest {

  private final AppleAssistant assistant = mock(AppleAssistant.class);
  private final TitleController controller = new TitleController(assistant);

  @Test
  void title_fromTheModel() {
    when(assistant.line(eq(TitleController.INSTRUCTIONS), eq("How do I bake bread?"), eq(24)))
        .thenReturn(Optional.of("Baking Bread"));
    var result = controller.title(new TitleController.TitleRequest("  How do I bake bread?\n"));
    assertThat(result.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(result.getBody()).isEqualTo(Map.of("title", "Baking Bread"));
  }

  @Test
  void noTitle_204_andLongTextIsCut() {
    when(assistant.line(anyString(), anyString(), eq(24))).thenReturn(Optional.empty());
    String longText = "y".repeat(TitleController.MAX_INPUT + 50);
    assertThat(controller.title(new TitleController.TitleRequest(longText)).getStatusCode())
        .isEqualTo(HttpStatus.NO_CONTENT);
    verify(assistant).line(TitleController.INSTRUCTIONS, "y".repeat(TitleController.MAX_INPUT), 24);
  }

  @Test
  void blankText_400() {
    assertThat(controller.title(null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    assertThat(controller.title(new TitleController.TitleRequest(null)).getStatusCode())
        .isEqualTo(HttpStatus.BAD_REQUEST);
    assertThat(controller.title(new TitleController.TitleRequest("  ")).getStatusCode())
        .isEqualTo(HttpStatus.BAD_REQUEST);
  }
}

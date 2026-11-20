package com.lantz.spock.assist;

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

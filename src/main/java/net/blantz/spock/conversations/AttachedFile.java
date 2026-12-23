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
package net.blantz.spock.conversations;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import org.jspecify.annotations.Nullable;

/**
 * A text or code file attached to a user message: sent to the model as a fenced block labeled with
 * its path.
 *
 * @param path the file's name or repository path
 * @param content the file's text
 * @param blob the file's git blob id when it was read from a project's branch (the base an apply
 *     checks against), else {@code null}
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AttachedFile(String path, String content, @Nullable String blob) {

  /**
   * A file attached from the user's computer (no blob id).
   *
   * @param path the file's name
   * @param content the file's text
   */
  public AttachedFile(final String path, final String content) {
    this(path, content, null);
  }
}

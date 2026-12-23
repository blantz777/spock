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

/**
 * The repo and branch a conversation works in (a Spock project workspace): files are read from that
 * branch through git-agent, and the router limits code context to the repo.
 *
 * @param repo the repo name, as git-agent knows it
 * @param branch the branch
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Project(String repo, String branch) {}

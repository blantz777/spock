package com.lantz.spock.conversations;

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

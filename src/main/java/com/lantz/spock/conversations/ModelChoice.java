package com.lantz.spock.conversations;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * The model a conversation was last using, restored when it is opened again.
 *
 * @param model the model name (e.g. {@code auto}, {@code coder})
 * @param provider the provider preset (e.g. {@code ollama} for the cluster), or {@code null}
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ModelChoice(String model, String provider) {}

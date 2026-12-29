package com.sonus.core;

import com.sonus.core.config.SonusProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(SonusProperties.class)
public class SonusCoreApplication {

    public static void main(String[] args) {
        SpringApplication.run(SonusCoreApplication.class, args);
    }
}

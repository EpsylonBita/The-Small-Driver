package com.thesmall.driver.core

internal data class OrderAlertPolicy(
    private val serviceRunning: Boolean,
    private val paired: Boolean,
    private val shiftOpen: Boolean,
    private val blockedByStore: Boolean,
    private val duty: String,
) {
    val active = serviceRunning && paired && shiftOpen && !blockedByStore &&
        (duty == "on_duty" || duty == "on_break")

    fun <T> ringing(ordersAwaitingAcceptance: List<T>): List<T> =
        if (active) ordersAwaitingAcceptance else emptyList()

    fun profileIntervalMs(visible: Boolean, ordersToDeliver: Int, ringing: Boolean, atStore: Boolean): Long? = when {
        !paired || !shiftOpen || blockedByStore -> null
        active && (ringing || ordersToDeliver == 0 || atStore) -> 15_000L
        visible -> 20_000L
        else -> null
    }
}

internal data class OrderAlert(
    val id: String,
    val number: String?,
    val address: String,
    val paymentState: String?,
    val cashAmount: Double,
    val cardAmount: Double,
    val currency: String?,
)

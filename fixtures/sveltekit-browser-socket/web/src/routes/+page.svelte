<script lang="ts">
  import { onMount } from 'svelte';
  import OrderBadge from '$lib/OrderBadge.svelte';
  import { openSocket, orders, watchOrder } from '$lib/stores/socket';

  onMount(() => {
    openSocket();
    watchOrder('latest');
  });
</script>

<h1>Orders</h1>
<ul>
  {#each $orders as order (order.id)}
    <li>{order.id}: <OrderBadge id={order.id} /></li>
  {/each}
</ul>

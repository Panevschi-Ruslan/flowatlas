<script lang="ts">
  import { io } from 'socket.io-client';

  let { id }: { id: string } = $props();
  let status = $state('new');

  const live = io({ path: '/api/socket.io', transports: ['websocket'] });
  live.on('on_order_update', (order: { id: string; status: string }) => {
    if (order.id === id) status = order.status;
  });
</script>

<span class="badge">{status}</span>
